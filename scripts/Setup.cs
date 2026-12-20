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
    static bool silent;

    [STAThread]
    static int Main(string[] args) {
        try {
            // NSIS normally relaunches its uninstaller and returns zero before
            // un.onInit runs. Do the silent shutdown in the registered launcher
            // so deployment tools can observe a timeout on the original process.
            if (Same(Path.GetFileName(Application.ExecutablePath), "Uninstall Loadout.exe")) {
                silent = args.Contains("/S");
                string folder = Application.StartupPath;
                if (silent) {
                    int status = Shutdown(folder);
                    if (status != 0) return status;
                }
                Process.Start(Path.Combine(folder, "Remove.exe"), silent ? "/S" : "");
                return 0;
            }
            silent = args[0] == "0";
            if (!silent) Application.EnableVisualStyles();
            switch (args[1]) {
                case "validate":
                    int result = Validate(args[2], args[3]);
                    return result == 0 ? Shutdown(args[2]) : result;
                case "shutdown": return Shutdown(args[2]);
                case "install": return Install(args[2], args[3], args[4]);
                case "remove": return ReplaceFiles(args[2], null, null, null);
                case "shortcut":
                    try { return Shortcut(args[2], args[3]); }
                    catch (Exception) { return 2; }
                case "cleanup": return Cleanup(args[2]);
                default: return 1;
            }
        } catch (Exception error) {
            if (!silent) MessageBox.Show(error.Message, "Loadout Setup");
            return 1;
        }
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

    static int Validate(string old, string destination) {
        while (old != "" && !File.Exists(Path.Combine(old, "Loadout.exe")) && !Empty(old)) {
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
                throw new IOException("Choose a folder outside Loadout data and installer cache folders.");
        }
        CheckParents(destination);
        if (old == "" || !Same(old, destination)) {
            if (!Empty(destination) || (old != "" && (Inside(destination, old) || Inside(old, destination)))) {
                if (!silent) MessageBox.Show("Choose an empty folder outside the existing installation.", "Loadout Setup");
                return InvalidFolder;
            }
        }
        try {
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
        if (!files.Contains("Loadout.exe") || !files.Contains(@"resources\app.asar"))
            throw new IOException("The Loadout download could not be extracted.");
        File.WriteAllLines(Path.Combine(payload, Inventory), files);

        int status = Validate(old, destination);
        if (status != 0) return status;
        if (old != "" && !File.Exists(Path.Combine(old, "Loadout.exe"))) old = "";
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
                if (Running(old).Length != 0) return TimeoutExit;
                string[] originals = InstalledFiles(old, files).ToArray();
                Directory.CreateDirectory(backup);
                foreach (string path in originals) {
                    string saved = Path.Combine(backup, moved.Count.ToString());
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
            Directory.Delete(backup, true);
            foreach (string path in new[] { Path.Combine(old, "locales"), Path.Combine(old, "resources"), old })
                if (Directory.Exists(path) && Empty(path)) Directory.Delete(path);
        }
        return 0;
    }

    // WScript.Shell reads the one expected .lnk without resolving or
    // launching it. Treat unreadable links as conflicts.
    static int Shortcut(string path, string folder) {
        try {
            if (IsLink(path) || folder == "") return 2;
        } catch (FileNotFoundException) { return 0; }
          catch (DirectoryNotFoundException) { return 0; }
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link = shell.CreateShortcut(path);
        return Same(link.TargetPath, Path.Combine(folder, "Loadout.exe")) && link.Arguments == "" ? 1 : 2;
    }

    static int Cleanup(string folder) {
        do {
            try {
                if (IsLink(folder)) throw new IOException("Linked folder.");
                // Directory.Delete does not descend into directory junctions.
                Directory.Delete(folder, true);
                return 0;
            } catch (DirectoryNotFoundException) { return 0; }
              catch (FileNotFoundException) { return 0; }
              catch (IOException) { }
              catch (UnauthorizedAccessException) { }
        } while (RetryFolder("Loadout was removed", "Some files remain. Close any programs using this folder and retry.", folder));
        if (silent) File.AppendAllText(Path.Combine(Path.GetTempPath(), "Loadout-uninstall.log"),
            "Loadout removed. Could not clear " + folder + Environment.NewLine);
        return 1;
    }

    // A separate main process can own each profile. Include Chromium children
    // in the exit check, but only the main processes listen for requests.
    static int[] Running(string folder) {
        string exe = Path.Combine(folder, "Loadout.exe");
        var ids = new List<int>();
        foreach (var process in Process.GetProcessesByName("Loadout")) {
            using (process) {
                try {
                    var module = process.MainModule;
                    if (module != null && Same(module.FileName, exe)) ids.Add(process.Id);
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
