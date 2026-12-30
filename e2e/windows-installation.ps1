param(
  [Parameter(Mandatory)][ValidateSet('AssertClean', 'Startup', 'Install', 'Remove', 'Cleanup')][string]$Action,
  [string]$Installer,
  [string]$Version,
  [ValidateSet('Custom', 'Remembered', 'Moved', 'Default')][string]$Location
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# The per-user NSIS GUID derived from the permanent app ID (ADR-0011).
$guid = 'e6fd123d-fe26-526f-8330-318808c2d519'
$windows = 'Software\Microsoft\Windows\CurrentVersion'
$programs = [Environment]::GetFolderPath('Programs', 'DoNotVerify')
$shortcut = Join-Path $programs 'Loadout.lnk'
$defaultDirectory = Join-Path $env:LOCALAPPDATA 'Programs\loadout'
$customDirectory = Join-Path $env:LOCALAPPDATA 'Programs\Loadout installer test'
# The 0.0.0 baseline keeps the executable name from releases up to 0.3.0.
$oldName, $newName = 'Loadout', 'Loadout App'

function Get-LoadoutEntries {
  foreach ($root in "HKCU:\$windows\Uninstall", "HKLM:\$windows\Uninstall") {
    if (Test-Path -LiteralPath $root) {
      Get-ItemProperty "$root\*" |
        Where-Object { $_.PSChildName -eq $guid -or $_.DisplayName -match '^Loadout(\s|$)' }
    }
  }
}

function Get-LoadoutLinks {
  if (!(Test-Path -LiteralPath $programs)) { return }
  Get-ChildItem -LiteralPath $programs -Filter 'Loadout*.lnk' -Recurse
}

function Get-LoadoutStartup {
  $command = (Get-ItemProperty -LiteralPath "HKCU:\$windows\Run" -Name Loadout -ErrorAction SilentlyContinue).Loadout
  $approval = (Get-ItemProperty -LiteralPath "HKCU:\$windows\Explorer\StartupApproved\Run" -Name Loadout -ErrorAction SilentlyContinue).Loadout
  @{ command = $command; approval = ($approval -join ',') }
}

if ($Action -eq 'Startup') {
  Get-LoadoutStartup | ConvertTo-Json -Compress
  return
}

function Assert-Clean {
  $startup = Get-LoadoutStartup
  if ($startup.command -or $startup.approval) { throw 'Unexpected Loadout startup entry.' }
  if ((Get-LoadoutEntries) -or (Get-LoadoutLinks) -or
      (Test-Path -LiteralPath $defaultDirectory) -or (Test-Path -LiteralPath $customDirectory) -or
      (Test-Path "HKCU:\Software\$guid") -or (Test-Path "HKLM:\Software\$guid")) {
    throw 'Expected a clean test account without a Loadout installation.'
  }
}

function Wait-LoadoutExit {
  $deadline = [DateTime]::UtcNow.AddSeconds(10)
  while (Get-Process -Name $oldName, $newName -ErrorAction SilentlyContinue) {
    if ([DateTime]::UtcNow -ge $deadline) {
      throw 'Quit Loadout before running the installer checks.'
    }
    Start-Sleep -Milliseconds 200
  }
}

if ($Action -eq 'AssertClean') {
  Assert-Clean
  Wait-LoadoutExit
  foreach ($path in @(
    "$env:APPDATA\Loadout Desktop", "$env:APPDATA\loadout", "$env:APPDATA\Loadout Development",
    "$env:LOCALAPPDATA\loadout-updater", (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Loadout.lnk')
  )) {
    if (Test-Path -LiteralPath $path) { throw "Expected a disposable desktop. Found $path." }
  }
  return
}

if ($Action -eq 'Install') {
  $arguments = @('/S', '/currentuser')
  # NSIS requires /D last and unquoted, including paths containing spaces.
  if ($Location -eq 'Custom') { $arguments += "/D=$customDirectory" }
  if ($Location -eq 'Moved') { $arguments += "/D=$defaultDirectory" }
  $process = Start-Process -FilePath $Installer -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "Setup exited with code $($process.ExitCode)." }
  $directory = if ($Location -in 'Moved', 'Default') { $defaultDirectory } else { $customDirectory }
} else {
  $directory = if (Test-Path -LiteralPath $customDirectory) { $customDirectory } else { $defaultDirectory }
}
$uninstaller = Join-Path $directory 'Uninstall Loadout.exe'
if ($Action -eq 'Cleanup' -and !(Test-Path -LiteralPath $uninstaller)) { return }
$entry = Get-ItemProperty -LiteralPath "HKCU:\$windows\Uninstall\$guid"
if ($entry.UninstallString -ne ('"' + $uninstaller + '" /currentuser')) {
  throw 'Unexpected Windows Settings uninstall command.'
}
if ($Action -eq 'Cleanup') {
  # Only the failed test's installation can be stopped during teardown.
  Get-Process -Name $oldName, $newName -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and (Split-Path $_.Path) -eq $directory } | Stop-Process -Force
}
Wait-LoadoutExit
if ($Action -in 'Remove', 'Cleanup') {
  # NSIS relaunches from Temp. Wait for descendants and check the actual result.
  $removal = Start-Process -FilePath $uninstaller -ArgumentList '/currentuser', '/S', '--delete-app-data' -Wait -PassThru -WindowStyle Hidden
  if ($removal.ExitCode -ne 0) { throw "Uninstall failed: $($removal.ExitCode)" }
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
  $path = [Environment]::GetFolderPath($folder, 'DoNotVerify')
  if ((Test-Path -LiteralPath $path) -and (Get-ChildItem -LiteralPath $path -Filter 'Loadout*.lnk')) {
    throw "Unexpected Loadout shortcut in $folder."
  }
}
foreach ($key in "HKCU:\$windows\Run", "HKLM:\$windows\Run") {
  if ($Location -in 'Remembered', 'Moved' -and $key -like 'HKCU:*') { continue }
  if ((Test-Path $key) -and ((Get-Item $key).Property -match 'loadout')) {
    throw 'Unexpected Loadout login item.'
  }
}
$name, $otherName = if ($Version -eq '0.0.0') { $oldName, $newName } else { $newName, $oldName }
$exe = Join-Path $directory "$name.exe"
if (Test-Path -LiteralPath (Join-Path $directory "$otherName.exe")) {
  throw "Setup left $otherName.exe behind."
}
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -ne $exe -or $link.Arguments -or !(Test-Path -LiteralPath $exe)) {
  throw 'Broken Loadout Start menu shortcut.'
}
@{ executable = $link.TargetPath; shortcut = $shortcut } | ConvertTo-Json -Compress
