param(
  [Parameter(Mandatory)][ValidateSet('AssertClean', 'Installed', 'Remove', 'Cleanup')][string]$Action,
  [string]$Version
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# The per-user NSIS GUID derived from the permanent app ID (ADR-0011).
$guid = 'e6fd123d-fe26-526f-8330-318808c2d519'
$windows = 'Software\Microsoft\Windows\CurrentVersion'
$programs = [Environment]::GetFolderPath('Programs')
$shortcut = Join-Path $programs 'Loadout.lnk'
$directory = Join-Path $env:LOCALAPPDATA 'Programs\loadout'
$exe = Join-Path $directory 'Loadout.exe'
$uninstaller = Join-Path $directory 'Uninstall Loadout.exe'

function Get-LoadoutEntries {
  Get-ItemProperty "HKCU:\$windows\Uninstall\*", "HKLM:\$windows\Uninstall\*" |
    Where-Object { $_.PSChildName -eq $guid -or $_.DisplayName -match '^Loadout(\s|$)' }
}

function Get-LoadoutLinks {
  Get-ChildItem -LiteralPath $programs -Filter 'Loadout*.lnk' -Recurse
}

function Assert-Clean {
  if ((Get-LoadoutEntries) -or (Get-LoadoutLinks) -or (Test-Path -LiteralPath $directory) -or
      (Test-Path "HKCU:\Software\$guid") -or (Test-Path "HKLM:\Software\$guid")) {
    throw 'Expected a clean test account without a Loadout installation.'
  }
}

if ($Action -eq 'Cleanup' -and !(Test-Path -LiteralPath $uninstaller)) { return }
if (Get-Process -Name Loadout -ErrorAction SilentlyContinue) {
  throw 'Quit Loadout before running the installer checks.'
}
if ($Action -eq 'AssertClean') {
  Assert-Clean
  return
}

$entry = Get-ItemProperty -LiteralPath "HKCU:\$windows\Uninstall\$guid"
if ($entry.UninstallString -ne ('"' + $uninstaller + '" /currentuser')) {
  throw 'Unexpected Windows Settings uninstall command.'
}
if ($Action -in 'Remove', 'Cleanup') {
  $process = Start-Process -FilePath $uninstaller -ArgumentList '/currentuser', '/S' -Wait -PassThru -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "Uninstall failed with exit code $($process.ExitCode)." }
  Assert-Clean
  return
}

if (@(Get-LoadoutEntries).Count -ne 1 -or $entry.DisplayVersion -ne $Version) {
  throw "Expected one Windows Settings registration for Loadout $Version."
}
if (@(Get-LoadoutLinks).Count -ne 1 -or !(Test-Path -LiteralPath $shortcut)) {
  throw 'Expected a single Loadout Start menu shortcut.'
}
foreach ($folder in 'DesktopDirectory', 'CommonDesktopDirectory', 'Startup', 'CommonStartup') {
  if (Get-ChildItem -LiteralPath ([Environment]::GetFolderPath($folder)) -Filter 'Loadout*.lnk') {
    throw "Unexpected Loadout shortcut in $folder."
  }
}
foreach ($key in "HKCU:\$windows\Run", "HKLM:\$windows\Run") {
  if ((Test-Path $key) -and ((Get-Item $key).Property -match 'loadout')) {
    throw 'Unexpected Loadout login item.'
  }
}
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -ne $exe -or $link.Arguments -or !(Test-Path -LiteralPath $exe)) {
  throw 'Broken Loadout Start menu shortcut.'
}
@{ executable = $link.TargetPath; shortcut = $shortcut } | ConvertTo-Json -Compress
