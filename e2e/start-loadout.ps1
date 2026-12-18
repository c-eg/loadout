param(
  [Parameter(Mandatory)][string]$Shortcut,
  [Parameter(Mandatory)][string]$LaunchProfile
)
$ErrorActionPreference = 'Stop'

# Electron can create an untitled helper window before its main window.
# Process.CloseMainWindow can target that helper instead.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LoadoutWindow {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static bool Close(uint processId) {
    // Other windows (including Explorer) can have the same title.
    var window = IntPtr.Zero;
    while ((window = FindWindowEx(IntPtr.Zero, window, null, "Loadout")) != IntPtr.Zero) {
      uint pid;
      if (GetWindowThreadProcessId(window, out pid) != 0 && pid == processId)
        return PostMessage(window, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    }
    return false;
  }
}
'@

$app = Start-Process -FilePath $Shortcut -ArgumentList ('"--user-data-dir={0}"' -f $LaunchProfile) -PassThru -WindowStyle Hidden
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  while (!$app.HasExited -and [DateTime]::UtcNow -lt $deadline) {
    if ([LoadoutWindow]::Close($app.Id) -and $app.WaitForExit(15000)) { return }
    Start-Sleep -Milliseconds 100
  }
  throw 'Could not open and close Loadout through its Start menu shortcut.'
} finally {
  if (!$app.HasExited) { $app.Kill() }
}
