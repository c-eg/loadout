// Windows-only operations that NSIS cannot safely perform with its stock
// plug-ins. Compiled with the inbox .NET Framework compiler (C# 5).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class Setup {
    const int BlockedRepair = 20, TimeoutExit = 21, InvalidFolder = 22;
    // Shipped by releases up to 0.3.0.
    const string LegacyExecutable = "Loadout.exe";
    static readonly string[] Executables = { "Loadout App.exe", LegacyExecutable };
    static bool silent;

    [STAThread]
    static int Main(string[] args) {
        try {
            // Older electron-builder releases copy the registered launcher to
            // old-uninstaller.exe and append the unquoted install path last.
            int marker = Environment.CommandLine.IndexOf(" _?=", StringComparison.Ordinal);
            if (args.Contains("/S") && marker >= 0)
                return LaunchRemoval(args, Environment.CommandLine.Substring(marker + 4).TrimEnd(), true);
            if (Same(Path.GetFileName(Application.ExecutablePath), "Uninstall Loadout.exe"))
                return LaunchRemoval(args, Application.StartupPath, args.Contains("--updated"));
            silent = args[0] == "0";
            if (!silent) Application.EnableVisualStyles();
            switch (args[1]) {
                case "validate":
                    int result = Validate(args[2], args[3]);
                    return result == 0 ? Shutdown(args[2]) : result;
                case "shutdown":
                    int status = Shutdown(args[2]);
                    if (status != 0) ReportRemoval(status);
                    return status;
                case "failed": ReportRemoval(1); return 1;
                case "done":
                    ReportRemoval(0);
                    string launcher = ParkedLauncher(args[2]);
                    if (launcher != null) {
                        for (int attempt = 0; ; ++attempt) {
                            try { File.Delete(launcher); break; }
                            catch (IOException) { }
                            catch (UnauthorizedAccessException) { }
                            if (attempt == 20) { LogRemaining(launcher); break; }
                            Thread.Sleep(100);
                        }
                    }
                    return 0;
                case "install": return Install(args[2], args[3], args[4]);
                case "remove":
                    int removal = ReplaceFiles(args[2], null, null, null);
                    if (removal != 0) ReportRemoval(removal);
                    return removal;
                case "shortcut":
                    try { return Shortcut(args[2], args[3]); }
                    catch (Exception) { return 2; }
                case "retarget":
                    if (Shortcut(args[2], args[3]) == 1) {
                        dynamic link = OpenShortcut(args[2]);
                        link.TargetPath = Path.Combine(args[3], LegacyExecutable);
                        link.Save();
                    }
                    return 0;
                case "profile": return Cleanup(args[2], false);
                case "cache": return Cleanup(args[2], true);
                case "store":
                    CheckParents(Path.GetDirectoryName(args[3]));
                    Directory.CreateDirectory(Path.GetDirectoryName(args[3]));
                    if (!File.Exists(args[3])) File.Copy(args[2], args[3]);
                    return 0;
                default: return 1;
            }
        } catch (Exception error) {
            if (args.Length > 1 && (args[1] == "remove" || args[1] == "shutdown")) ReportRemoval(1);
            if (!silent) MessageBox.Show(error.Message, "Loadout Setup");
            return 1;
        }
    }

    // NSIS self-copies before un.onInit and returns zero from the original
    // process. Keep the silent launcher alive through registry and cache
    // cleanup. The mapped launcher itself must leave the install tree too.
    const string ResultChannel = "LOADOUT_UNINSTALL_RESULT";

    static int LaunchRemoval(string[] args, string folder, bool replacement) {
        silent = args.Contains("/S") || replacement;
        var worker = new ProcessStartInfo(Path.Combine(folder, "Remove.exe")) {
            UseShellExecute = false, WorkingDirectory = Path.GetTempPath()
        };
        if (!silent) {
            Process.Start(worker);
            return 0;
        }
        string channel = Guid.NewGuid().ToString();
        worker.EnvironmentVariables[ResultChannel] = channel;
        worker.Arguments = replacement ? "/S --updated" : "/S";
        using (var removed = new EventWaitHandle(false, EventResetMode.ManualReset, channel + 0))
        using (var failed = new EventWaitHandle(false, EventResetMode.ManualReset, channel + 1))
        using (var timeout = new EventWaitHandle(false, EventResetMode.ManualReset, channel + TimeoutExit))
        using (var process = Process.Start(worker)) {
            int result = WaitHandle.WaitAny(new WaitHandle[] { removed, failed, timeout }, 90000);
            return result == 0 ? 0 : result == 2 ? TimeoutExit : 1;
        }
    }

    static void ReportRemoval(int status) {
        string channel = Environment.GetEnvironmentVariable(ResultChannel);
        EventWaitHandle signal;
        if (channel != null && EventWaitHandle.TryOpenExisting(channel + status, out signal))
            using (signal) signal.Set();
    }

    // Windows permits renaming the running image on the same volume, but it
    // cannot be deleted until the caller receives the final result and exits.
    static string ParkedLauncher(string folder) {
        Guid id;
        if (!Guid.TryParse(Environment.GetEnvironmentVariable(ResultChannel), out id)) return null;
        string temp = Application.StartupPath;
        if (!Same(Path.GetPathRoot(temp), Path.GetPathRoot(folder)))
            temp = Path.GetDirectoryName(folder);
        return Path.Combine(temp, "Loadout-" + id + ".exe");
    }

    static bool Same(string a, string b) {
        return string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }

    static bool Inside(string path, string parent) {
        return path.StartsWith(parent + @"\", StringComparison.OrdinalIgnoreCase);
    }

    static bool IsLink(string path) {
        return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
    }

    // An inaccessible folder is not evidence that it is empty.
    static bool Empty(string path) {
        try {
            return !IsLink(path) && !Directory.EnumerateFileSystemEntries(path).Any();
        } catch (FileNotFoundException) { return true; }
          catch (DirectoryNotFoundException) { return true; }
          catch (IOException) { return false; }
          catch (UnauthorizedAccessException) { return false; }
    }

    static void CheckParents(string path) {
        for (var parent = new DirectoryInfo(path); parent != null; parent = parent.Parent)
            if (parent.Exists && (parent.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Choose a folder outside linked directories.");
    }

    static bool HasExecutable(string folder) {
        return Executables.Any(name => File.Exists(Path.Combine(folder, name)));
    }

    static int Validate(string old, string destination) {
        while (old != "" && !HasExecutable(old) && !Empty(old)) {
            if (!RetryFolder("Cannot safely repair Loadout",
                "The recorded folder is not empty or cannot be checked. Back up and move its contents before trying again, even if you choose a different destination.", old))
                return BlockedRepair;
        }

        // Reserve the profile and cache even when they do not yet exist.
        string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach (string reserved in new[] { Path.Combine(local, "loadout-updater"),
            Path.Combine(roaming, "loadout"), Path.Combine(roaming, "Loadout Desktop"),
            Path.Combine(roaming, "Loadout Development") }) {
            if (Same(destination, reserved) || Inside(destination, reserved) || Inside(reserved, destination))
            {
                if (!silent) MessageBox.Show("Choose a folder outside Loadout data and installer cache folders.", "Loadout Setup");
                return InvalidFolder;
            }
        }
        if (old == "" || !Same(old, destination)) {
            if (!Empty(destination) || (old != "" && (Inside(destination, old) || Inside(old, destination)))) {
                if (!silent) MessageBox.Show("Choose an empty folder outside the existing installation.", "Loadout Setup");
                return InvalidFolder;
            }
        }
        try {
            CheckParents(destination);
            Directory.CreateDirectory(destination);
            using (new FileStream(Path.Combine(destination, Path.GetRandomFileName()),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) {}
        } catch (Exception) {
            if (!silent) MessageBox.Show("Loadout cannot write to this folder. Choose a different folder.", "Loadout Setup");
            return InvalidFolder;
        }
        return 0;
    }

    // Never run an earlier uninstaller. It may kill a process or honour a
    // legacy data purge switch. Only replace files that shipped with Loadout.
    const string Inventory = "loadout-files.txt";

    static int Install(string old, string destination, string payload) {
        string[] files = Directory.GetFiles(payload, "*", SearchOption.AllDirectories)
            .Select(file => file.Substring(payload.Length + 1)).ToArray();
        if (!files.Intersect(Executables).Any() || !files.Contains(@"resources\app.asar"))
            throw new IOException("The Loadout download could not be extracted.");
        File.WriteAllLines(Path.Combine(payload, Inventory), files);

        int status = Validate(old, destination);
        if (status != 0) return status;
        if (old != "" && !HasExecutable(old)) old = "";
        return ReplaceFiles(old, destination, payload, files);
    }

    static IEnumerable<string> InstalledFiles(string folder, string[] legacyFiles) {
        CheckParents(folder);
        string inventory = Path.Combine(folder, Inventory);
        string[] files = File.Exists(inventory) ? File.ReadAllLines(inventory) : legacyFiles;
        if (files == null) throw new IOException("Cannot verify the Loadout installation folder.");
        foreach (string name in files.Concat(new[] { Inventory })) {
            string path = Path.GetFullPath(Path.Combine(folder, name));
            if (!Inside(path, folder)) throw new IOException("Invalid installation file list.");
            CheckParents(Path.GetDirectoryName(path));
            if (File.Exists(path)) yield return path;
        }
    }

    // Keep the old payload on the same volume until every new file lands.
    // A sharing violation or failed copy must not leave a half-removed app.
    static int ReplaceFiles(string old, string destination, string payload, string[] files) {
        var moved = new Dictionary<string, string>();
        var added = new List<string>();
        string backup = Path.Combine(old, Path.GetRandomFileName());
        try {
            if (old != "") {
                int status = Shutdown(old);
                if (status != 0) return status;
                // Releases without an inventory only ever shipped the old executable.
                string[] legacyFiles = files == null ? null
                    : files.Except(Executables).Concat(new[] { LegacyExecutable }).ToArray();
                string[] originals = InstalledFiles(old, legacyFiles).ToArray();
                Directory.CreateDirectory(backup);
                foreach (string path in originals) {
                    string parked = payload == null && Same(path, Path.Combine(old, "Uninstall Loadout.exe"))
                        ? ParkedLauncher(old) : null;
                    string saved = parked ?? Path.Combine(backup, moved.Count.ToString());
                    File.Move(path, saved);
                    moved.Add(path, saved);
                }
            }
            if (payload != null) {
                foreach (string name in files.Concat(new[] { Inventory })) {
                    string target = Path.Combine(destination, name);
                    string parent = Path.GetDirectoryName(target);
                    CheckParents(parent);
                    Directory.CreateDirectory(parent);
                    File.Copy(Path.Combine(payload, name), target);
                    added.Add(target);
                }
            }
        } catch {
            foreach (string path in added) File.Delete(path);
            foreach (var pair in moved) File.Move(pair.Value, pair.Key);
            if (moved.Count > 0) Directory.Delete(backup);
            throw;
        }
        if (old != "") {
            // Cleanup cannot invalidate an already committed move.
            for (int attempt = 0; ; ++attempt) {
                try {
                    foreach (string saved in moved.Values)
                        if (Inside(saved, backup) && File.Exists(saved) && !IsLink(saved) && (File.GetAttributes(saved) & FileAttributes.ReadOnly) != 0)
                            File.SetAttributes(saved, FileAttributes.Normal);
                    if (Directory.Exists(backup)) Directory.Delete(backup, true);
                    foreach (string path in new[] { Path.Combine(old, "locales"), Path.Combine(old, "resources"), old })
                        if (Directory.Exists(path) && Empty(path)) Directory.Delete(path);
                    break;
                } catch (IOException) { }
                  catch (UnauthorizedAccessException) { }
                if (attempt < 10) { Thread.Sleep(100); continue; }
                if (silent) { LogRemaining(backup); break; }
                if (!RetryFolder("Old files remain", "Setup finished but could not clear all old files.", backup)) break;
            }
        }
        return 0;
    }

    // WScript.Shell reads the one expected .lnk without resolving or
    // launching it.
    static dynamic OpenShortcut(string path) {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        return shell.CreateShortcut(path);
    }

    // Treat unreadable links as conflicts.
    static int Shortcut(string path, string folder) {
        try {
            if (IsLink(path) || folder == "") return 2;
        } catch (FileNotFoundException) { return 0; }
          catch (DirectoryNotFoundException) { return 0; }
        dynamic link = OpenShortcut(path);
        string target = link.TargetPath;
        bool standard = Executables.Any(name => Same(target, Path.Combine(folder, name)));
        return standard && link.Arguments == "" ? 1 : 2;
    }

    static void LogRemaining(string folder) {
        try {
            File.AppendAllText(Path.Combine(Path.GetTempPath(), "Loadout-uninstall.log"),
                "Could not clear " + folder + Environment.NewLine);
        } catch (IOException) { }
          catch (UnauthorizedAccessException) { }
    }

    // A custom --user-data-dir or an AI Tool can point inside the profile.
    // Refuse an ambiguous tree instead of walking through it during deletion.
    sealed class ProtectedFolder : IOException { }

    static void VerifyProfile(string folder, string library, bool inSkill = false) {
        if (!inSkill && File.Exists(Path.Combine(folder, "SKILL.md"))) {
            if (!Same(Path.GetDirectoryName(folder), library)) throw new ProtectedFolder();
            // A Library Skill can ship examples with their own SKILL.md.
            inSkill = true;
        }
        foreach (string child in Directory.EnumerateDirectories(folder)) {
            string name = Path.GetFileName(child);
            if (IsLink(child) || Same(name, "Loadout Desktop") || Same(name, "Loadout Development"))
                throw new ProtectedFolder();
            VerifyProfile(child, library, inSkill);
        }
    }

    static int Cleanup(string folder, bool cache) {
        do {
            try {
                if (IsLink(folder)) throw new ProtectedFolder();
                CheckParents(folder);
                if (cache) {
                    // The installer is the only disposable file we put here.
                    File.Delete(Path.Combine(folder, "installer.exe"));
                    if (Empty(folder)) Directory.Delete(folder);
                } else {
                    VerifyProfile(folder, Path.Combine(folder, "library"));
                    Directory.Delete(folder, true);
                }
                return 0;
            } catch (DirectoryNotFoundException) { return 0; }
              catch (FileNotFoundException) { return 0; }
              catch (ProtectedFolder) {
                if (RetryFolder("Loadout was removed",
                    "This folder contains a link, another profile or a Skill outside the Library. Back up and move the protected items before retrying.", folder)) continue;
                break;
              }
              catch (IOException) { }
              catch (UnauthorizedAccessException) { }
            if (!RetryFolder("Loadout was removed", "Some files remain. Close any programs using this folder and retry.", folder)) break;
        } while (true);
        if (silent) LogRemaining(folder);
        return 1;
    }

    // A separate main process can own each profile. Include Chromium children
    // in the exit check, but only the main processes listen for requests.
    static int[] Running(string folder) {
        var ids = new List<int>();
        foreach (var process in Executables.SelectMany(name =>
            Process.GetProcessesByName(Path.GetFileNameWithoutExtension(name)))) {
            using (process) {
                try {
                    var module = process.MainModule;
                    if (module != null && Executables.Any(name => Same(module.FileName, Path.Combine(folder, name))))
                        ids.Add(process.Id);
                } catch (InvalidOperationException) { } // exited during enumeration
                  catch (System.ComponentModel.Win32Exception) {
                    if (!process.HasExited && process.SessionId == Process.GetCurrentProcess().SessionId)
                        throw;
                }
            }
        }
        return ids.ToArray();
    }

    static bool RequestExit(int pid) {
        try {
            using (var pipe = new NamedPipeClientStream(".", "loadout-quit-" + pid, PipeDirection.Out)) {
                pipe.Connect(20);
                pipe.WriteByte(1);
                return true;
            }
        } catch (TimeoutException) { return false; }
          catch (IOException) { return false; }
          catch (UnauthorizedAccessException) { return false; }
    }

    static int Shutdown(string folder) {
        if (folder == "" || Running(folder).Length == 0) return 0;
        if (!silent && Ask("Loadout is running",
            "Loadout will finish ongoing Skill operations before it exits.",
            "Close Loadout and continue") != 100) return 1;

        for (;;) {
            var timer = Stopwatch.StartNew();
            bool requested = false;
            while (timer.Elapsed.TotalSeconds < 30) {
                int[] running = Running(folder);
                if (running.Length == 0) return 0;
                if (!requested) {
                    foreach (int pid in running) requested |= RequestExit(pid);
                    if (!silent && !requested && timer.Elapsed.TotalSeconds >= 2) break;
                }
                Thread.Sleep(200);
            }
            if (Running(folder).Length == 0) return 0;
            if (silent) return TimeoutExit;
            if (Ask("Loadout is still running",
                (requested ? "A Skill operation may still be finishing. " : "This version may need to be closed manually. ") +
                "Choose Exit Loadout from the system tray if available, then retry. Cancelling leaves the installation intact.",
                "Retry") != 100) return 1;
        }
    }

    static bool RetryFolder(string title, string message, string folder) {
        if (silent) return false;
        for (;;) {
            int answer = Ask(title, message + "\n\n" + folder, "Retry", "Open folder");
            if (answer != 101) return answer == 100;
            Process.Start("explorer.exe", "\"" + folder + "\"");
        }
    }

    // TASKDIALOGCONFIG and TASKDIALOG_BUTTON use byte packing on both architectures.
    [StructLayout(LayoutKind.Sequential, Pack = 1, CharSet = CharSet.Unicode)]
    struct Dialog {
        public uint size;
        public IntPtr parent, instance;
        public uint flags, commonButtons;
        public string caption;
        public IntPtr icon;
        public string title, text;
        public uint count;
        public IntPtr buttons;
        public int defaultButton;
        public uint radios;
        public IntPtr radioButtons;
        public int defaultRadio;
        public IntPtr verification, expanded, expand, collapse, footerIcon, footer, callback, data;
        public uint width;
    }

    [DllImport("comctl32.dll", PreserveSig = false)]
    static extern void TaskDialogIndirect(ref Dialog config, out int result, IntPtr radio, IntPtr checkedBox);

    static int Ask(string title, string text, params string[] choices) {
        int stride = 4 + IntPtr.Size;
        var dialog = new Dialog {
            size = (uint)Marshal.SizeOf(typeof(Dialog)), parent = IntPtr.Zero,
            flags = 0x10, commonButtons = 8, defaultButton = 2, // Cancel
            caption = "Loadout Setup", title = title, text = text,
            count = (uint)choices.Length, buttons = Marshal.AllocHGlobal(choices.Length * stride)
        };
        var labels = choices.Select(Marshal.StringToHGlobalUni).ToArray();
        try {
            for (int i = 0; i < labels.Length; ++i) {
                Marshal.WriteInt32(dialog.buttons, i * stride, 100 + i);
                Marshal.WriteIntPtr(dialog.buttons, i * stride + 4, labels[i]);
            }
            int result;
            TaskDialogIndirect(ref dialog, out result, IntPtr.Zero, IntPtr.Zero);
            return result;
        } finally {
            foreach (IntPtr label in labels) Marshal.FreeHGlobal(label);
            Marshal.FreeHGlobal(dialog.buttons);
        }
    }
}
