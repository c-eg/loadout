$ErrorActionPreference = 'Stop'
$null = New-Item -ItemType Directory -Force out/setup
# Use the .NET Framework that ships with Windows. Setup has no PowerShell,
# network, or developer tooling dependency at run time.
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize /win32manifest:scripts\Setup.manifest /out:out\setup\Setup.exe scripts\Setup.cs
if ($LASTEXITCODE) { exit $LASTEXITCODE }

Add-Type -AssemblyName System.Drawing
$fold = [Drawing.Image]::FromFile((Resolve-Path out/main/loadout.png))
function Write-Artwork([string]$Name, [int]$Width, [int]$Height, [int]$Size) {
  $bitmap = [Drawing.Bitmap]::new($Width, $Height, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = 'HighQualityBicubic'
  $graphics.SmoothingMode = 'AntiAlias'
  $graphics.Clear([Drawing.Color]::White)
  $left = $Width - $Size - 10
  $top = ($Height - $Size) / 2
  if ($Name -eq 'sidebar') {
    $left = ($Width - $Size) / 2
    $brush = [Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Rectangle]::new(0,0,$Width,$Height), [Drawing.Color]::FromArgb(37,48,71), [Drawing.Color]::FromArgb(9,12,20), 65)
    $graphics.FillRectangle($brush, 0, 0, $Width, $Height)
    $pen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(70,96,165,250))
    foreach ($diameter in 126, 158, 196, 244, 304) {
      $graphics.DrawEllipse($pen, ($Width-$diameter)/2, ($Height-$diameter)/2, $diameter, $diameter)
    }
    $pen.Dispose()
    $brush.Dispose()
  }
  $graphics.DrawImage($fold, [int]$left, [int]$top, $Size, $Size)
  $bitmap.Save("$PWD\out\setup\$Name.bmp", [Drawing.Imaging.ImageFormat]::Bmp)
  $graphics.Dispose()
  $bitmap.Dispose()
}
Write-Artwork header 150 57 42
Write-Artwork sidebar 164 314 96
$fold.Dispose()
