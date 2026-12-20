# Saves a window's client area as a PNG, including the window controls Chromium
# draws in it, while the window stays inactive, covered or off every display.
# Used by captureNativeWindow in scripts/capture-screenshots.mjs.
param(
  [Parameter(Mandatory)] [Int64] $Handle,
  [Parameter(Mandatory)] [string] $Path,
  [switch] $MatchWindowDpi
)
$ErrorActionPreference = "Stop"

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class LoadoutPrintWindow {
  [StructLayout(LayoutKind.Sequential)]
  struct Rect { public int Left, Top, Right, Bottom; }

  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);

  // PW_CLIENTONLY | PW_RENDERFULLCONTENT. Without PW_RENDERFULLCONTENT,
  // Chromium's GPU-composited content comes out blank.
  const uint ClientArea = 0x1 | 0x2;
  // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, so sizes are in physical pixels.
  static readonly IntPtr PhysicalPixels = new IntPtr(-4);

  public static void Save(IntPtr window, string path, bool matchWindowDpi) {
    // NSIS prints in logical pixels even on a scaled desktop.
    SetThreadDpiAwarenessContext(matchWindowDpi ? GetWindowDpiAwarenessContext(window) : PhysicalPixels);
    Rect client;
    if (!GetClientRect(window, out client))
      throw new InvalidOperationException("The window no longer exists.");
    using (var bitmap = new Bitmap(client.Right, client.Bottom, PixelFormat.Format24bppRgb))
    using (var graphics = Graphics.FromImage(bitmap)) {
      IntPtr dc = graphics.GetHdc();
      bool printed;
      try { printed = PrintWindow(window, dc, ClientArea); }
      finally { graphics.ReleaseHdc(dc); }
      if (!printed) throw new InvalidOperationException("PrintWindow failed.");
      bitmap.Save(path, ImageFormat.Png);
    }
  }
}
'@

[LoadoutPrintWindow]::Save([IntPtr]$Handle, $Path, $MatchWindowDpi.IsPresent)
