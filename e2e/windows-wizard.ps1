using namespace System.Windows.Automation
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Version,
  [string]$Evidence,
  [string]$Scenario = "Install",
  [string]$From
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
# Post clicks because a handler can open a modal dialog.
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Wizard {
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr window, int field);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, int msg, int w, int l);
}
'@

function Find-Control([string]$Name) {
  $deadline = [DateTime]::UtcNow.AddSeconds(40)
  do {
    $windows = [AutomationElement]::RootElement.FindAll([TreeScope]::Children, [Condition]::TrueCondition)
    foreach ($window in $windows) {
      if ($window.Current.Name -notlike 'Loadout*') { continue }
      $controls = $window.FindAll([TreeScope]::Descendants, [Condition]::TrueCondition)
      foreach ($control in $controls) {
        if ($control.Current.Name -like $Name -and !$control.Current.IsOffscreen) {
          $script:dialog = $window
          return $control
        }
      }
    }
    Start-Sleep -Milliseconds 100
  } until ([DateTime]::UtcNow -ge $deadline)
  throw "Missing '$Name'. Visible controls: $(($controls | ForEach-Object { $_.Current.Name }) -join ' | ')"
}

function Click([string]$Name) {
  $control = Find-Control $Name
  if (!$control.Current.IsEnabled -or ![Wizard]::PostMessage($control.Current.NativeWindowHandle, 0xf5, 0, 0)) {
    throw "Cannot click $Name."
  }
}

function Assert-Checked([string]$Name, [bool]$Expected) {
  $toggle = (Find-Control $Name).GetCurrentPattern([TogglePattern]::Pattern)
  if (($toggle.Current.ToggleState -eq 'On') -ne $Expected) { throw "Unexpected value for $Name." }
}

$default = Join-Path $env:LOCALAPPDATA 'Programs\loadout'
$custom = Join-Path $env:LOCALAPPDATA 'Programs\Loadout installer test'
# The 0.0.0 baseline keeps the executable name from releases up to 0.3.0.
$exeName = if ($Version -eq '0.0.0') { 'Loadout.exe' } else { 'Loadout App.exe' }
$key = 'HKCU:\Software\e6fd123d-fe26-526f-8330-318808c2d519'
$link = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Loadout.lnk'
$shell = New-Object -ComObject WScript.Shell
if ($Scenario -eq 'LegacyReplacement') {
  # Stock electron-builder copies the registered launcher, then appends
  # the unquoted installation folder. Wait only for the process it starts.
  $old = (Get-ItemProperty -LiteralPath $key).InstallLocation
  $copy = Join-Path $Evidence 'old-uninstaller.exe'
  Copy-Item -LiteralPath (Join-Path $old 'Uninstall Loadout.exe') -Destination $copy
  $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  if (!(Test-Path $run)) { $null = New-Item $run }
  try {
    Set-ItemProperty -LiteralPath $run -Name Loadout -Value "`"$old\$exeName`" --loadout-sign-in"
    $shortcut = $shell.CreateShortcut($link)
    $shortcut.TargetPath = Join-Path $old $exeName
    $shortcut.Save()
    $arguments = "/S /KEEP_APP_DATA /currentuser --updated _?=$old"
    # The older release would overwrite someone's own file with this name.
    $unrelated = Join-Path $old 'Loadout.exe'
    Set-Content -LiteralPath $unrelated -Value 'keep'
    $process = Start-Process -FilePath $copy -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $null = $process.Handle # Retain the exit code on Windows PowerShell 5.1.
    if (!$process.WaitForExit(60000) -or $process.ExitCode -eq 0 -or
        (Get-Content -LiteralPath $unrelated) -ne 'keep' -or !(Test-Path "$old\$exeName")) {
      throw "Replacement should stop at an unrelated Loadout.exe: $($process.ExitCode)"
    }
    Remove-Item -LiteralPath $unrelated
    $process = Start-Process -FilePath $copy -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $null = $process.Handle
    if (!$process.WaitForExit(60000) -or $process.ExitCode -ne 0 -or (Test-Path $old) -or
        !(Test-Path "$env:LOCALAPPDATA\loadout-updater\installer.exe") -or !(Test-Path $key)) {
      throw "Stock installer replacement failed: $($process.ExitCode)"
    }
    # The older release restores Loadout.exe and leaves both of these alone.
    if ((Get-ItemProperty -LiteralPath $run).Loadout -ne "`"$old\Loadout.exe`" --loadout-sign-in" -or
        $shell.CreateShortcut($link).TargetPath -ne "$old\Loadout.exe") {
      throw 'Startup or the desktop shortcut still uses the removed executable.'
    }
  } finally {
    Remove-Item -LiteralPath $copy
    Remove-Item -LiteralPath $link -ErrorAction Ignore
    Remove-ItemProperty -LiteralPath $run -Name Loadout -ErrorAction Ignore
  }
  return
}
if ($Scenario -eq 'Timeout') {
  # A real process at the registered path that cannot understand the request.
  $old = (Get-ItemProperty -LiteralPath $key).InstallLocation
  $exe = Join-Path $old $exeName
  Move-Item -LiteralPath $exe -Destination "$exe.saved"
  try {
    Copy-Item -LiteralPath "$env:SystemRoot\System32\ping.exe" -Destination $exe
    $legacy = Start-Process -FilePath $exe -ArgumentList '-t', '127.0.0.1' -WindowStyle Hidden -PassThru
    $timer = [Diagnostics.Stopwatch]::StartNew()
    foreach ($program in $Installer, (Join-Path $old 'Uninstall Loadout.exe')) {
      $timer.Restart()
      $process = Start-Process -FilePath $program -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
      if ($process.ExitCode -ne 21 -or $timer.Elapsed.TotalSeconds -lt 30 -or $legacy.HasExited) {
        throw "Expected a safe timeout, got $($process.ExitCode)."
      }
    }
  } finally {
    if ($legacy -and !$legacy.HasExited) { $legacy.Kill(); $legacy.WaitForExit() }
    Move-Item -LiteralPath "$exe.saved" -Destination $exe -Force
  }
  return
}

if ($Scenario -eq 'BlockedRepair') {
  $old = (Get-ItemProperty -LiteralPath $key).InstallLocation
  $sentinel = Join-Path $old 'keep.txt'
  $process = Start-Process -FilePath $Installer -ArgumentList '/S', "/D=$custom" -PassThru -Wait -WindowStyle Hidden
  if ($process.ExitCode -ne 20 -or (Get-Content -LiteralPath $sentinel) -ne 'keep') {
    throw "Unsafe repair returned $($process.ExitCode)."
  }
  return
}

function Save-Page([string]$Name) {
  if ($Evidence) {
    # UI Automation can see a new page before its first paint completes.
    Start-Sleep -Milliseconds 350
    & (Join-Path $PSScriptRoot '../scripts/print-window.ps1') -MatchWindowDpi -Handle $dialog.Current.NativeWindowHandle -Path (Join-Path $Evidence "$Name.png")
  }
}

if ($Scenario -in 'Delete','Keep','DeleteRunning') {
  $path = Join-Path (Get-ItemProperty -LiteralPath $key).InstallLocation 'Uninstall Loadout.exe'
  $null = Start-Process -FilePath $path -ArgumentList '/currentuser' -PassThru -WindowStyle Normal
  $option = 'Also delete my Loadout data'
  Assert-Checked $option $false
  Save-Page 'uninstall'
  Click $option
  Click 'Uninstall'
  $null = Find-Control '*Skills stored only in your Library*'
  Click 'No'
  Start-Sleep -Milliseconds 200
  Assert-Checked $option $false
  if ($Scenario -eq 'DeleteRunning') {
    Click $option
    Click 'Uninstall'
    Click 'Yes'
    $null = Find-Control 'Close Loadout and continue'
    Click 'Cancel'
    Assert-Checked $option $false
  }
  if ($Scenario -ne 'Keep') { Click $option }
  Click 'Uninstall'
  if ($Scenario -ne 'Keep') {
    $lock = [IO.File]::Open("$env:APPDATA\Loadout Desktop\held.txt", 'Create', 'Write', 'None')
    try {
      Click 'Yes'
      if ($Scenario -eq 'DeleteRunning') { Click 'Close Loadout and continue' }
      $null = Find-Control 'Open folder'
      $null = Find-Control '*Loadout Desktop*'
    } finally { $lock.Dispose() }
    Click 'Retry'
  }
  $null = Find-Control 'Finish'
  Save-Page 'removed'
  Click 'Finish'
  return
}

if ($Scenario -eq 'Conflict') {
  $shortcut = $shell.CreateShortcut($link)
  $shortcut.TargetPath = Join-Path $default $exeName
  $shortcut.Arguments = '--custom'
  $shortcut.Save()
}
if ($Scenario -eq 'CheckConflict') {
  if ($shell.CreateShortcut($link).Arguments -ne '--custom') { throw 'Lost custom shortcut.' }
  Remove-Item -LiteralPath $link
  return
}
if ($Scenario -eq 'LockedApp') {
  $lock = [IO.File]::Open("$default\resources\app.asar", 'Open', 'Read', 'Read')
  try {
    $process = Start-Process -FilePath (Join-Path $default 'Uninstall Loadout.exe') -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode -eq 0 -or !(Test-Path "$default\$exeName") -or !(Test-Path $key)) {
      throw 'Failed removal should restore the installation and report failure.'
    }
  } finally { $lock.Dispose() }
  return
}
if ($Scenario -eq 'LockedCache') {
  $log = Join-Path $env:TEMP 'Loadout-uninstall.log'
  $length = (Get-Item -LiteralPath $log -ErrorAction SilentlyContinue).Length
  $lock = [IO.File]::Open("$env:LOCALAPPDATA\loadout-updater\installer.exe", 'Open', 'Write', 'None')
  try {
    $process = Start-Process -FilePath (Join-Path $default 'Uninstall Loadout.exe') -ArgumentList '/S', '--delete-app-data' -WindowStyle Hidden -PassThru
    $null = $process.Handle
    if (!$process.WaitForExit(60000) -or $process.ExitCode -ne 0 -or (Test-Path $default) -or
        (Test-Path $key) -or (Get-Item -LiteralPath $log).Length -le $length) {
      throw 'Silent cache failure should log a warning after successful removal.'
    }
  } finally { $lock.Dispose() }
  return
}
$entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\e6fd123d-fe26-526f-8330-318808c2d519'
if ($Scenario -eq 'Replace') {
  if ($From) { Set-ItemProperty -LiteralPath $entry DisplayVersion $From }
  else { Remove-ItemProperty -LiteralPath $entry DisplayVersion }
}
$action = switch ($Scenario) {
  'Conflict' { 'Reinstall' }
  'Consent' { 'Reinstall' }
  'Drain' { 'Reinstall' }
  'Run' { 'Reinstall' }
  'Decline' { 'Downgrade' }
  default { $Scenario }
}
$wizard = Start-Process -FilePath $Installer -ArgumentList '/currentuser' -PassThru -WindowStyle Normal
try {
  $null = Find-Control "$action Loadout"
  $null = Find-Control $action
  $null = Find-Control '*preserves your Library*'
  if ($From) { $null = Find-Control "$From $([char]0x2192) $Version" }
  else { $null = Find-Control "Version $Version" }
  Save-Page $Scenario
  if ($Scenario -eq 'Replace' -and !$From) { return }
  if ($Scenario -eq 'Repair') {
    $old = (Get-ItemProperty -LiteralPath $key).InstallLocation
    $folder = Find-Control $old
    $folder.GetCurrentPattern([ValuePattern]::Pattern).SetValue($custom)
  }
  Click $action
  if ($action -eq 'Downgrade' -or $Scenario -eq 'Repair') {
    $null = Find-Control "*$From*$Version*Older releases*"
    $no = Find-Control 'No'
    # BS_DEFPUSHBUTTON remains observable on a non-foreground desktop.
    if (([Wizard]::GetWindowLong($no.Current.NativeWindowHandle, -16) -band 15) -ne 1) {
      throw 'No must be the default.'
    }
    if ($Scenario -eq 'Decline') {
      $null = [Wizard]::PostMessage($no.Current.NativeWindowHandle, 0x100, 13, 0)
      Start-Sleep -Milliseconds 200
      $null = Find-Control 'Downgrade Loadout'
      return
    }
    Click 'Yes'
  }
  if ($Scenario -eq 'Drain') { Click 'Close Loadout and continue' }
  if ($Scenario -eq 'Consent') {
    $null = Find-Control 'Close Loadout and continue'
    Click 'Cancel'
    $null = Find-Control 'Reinstall Loadout'
    return
  }
  if ($Scenario -eq 'Repair') {
    $null = Find-Control 'Open folder'
    $sentinel = Join-Path $old 'keep.txt'
    if ((Get-Content -LiteralPath $sentinel) -ne 'keep') { throw 'Lost protected file.' }
    Remove-Item -LiteralPath $sentinel
    Click 'Retry'
  }
  $null = Find-Control 'Finish'
  Assert-Checked 'Run Loadout' $true
  $choice = 'Create a desktop shortcut'
  Assert-Checked $choice ($Scenario -in 'Upgrade','Reinstall','Repair','Replace')
  $null = Find-Control 'View release notes'
  Save-Page "finish-$Scenario"
  if ($Scenario -eq 'Conflict') {
    if ((Find-Control $choice).Current.IsEnabled) { throw 'Conflict enabled.' }
    $null = Find-Control '*left it unchanged*'
  }
  if ($Scenario -ne 'Run') { Click 'Run Loadout' }
  if ($Scenario -in 'Install','Reinstall','Downgrade') { Click $choice }
  Click 'Finish'
  if (!$wizard.WaitForExit(15000) -or $wizard.ExitCode -ne 0) { throw 'Wizard did not finish.' }
  $location = (Get-ItemProperty -LiteralPath $key).InstallLocation
  if ((Get-ItemProperty -LiteralPath $entry).DisplayVersion -ne $Version) { throw 'Incorrect version.' }
  if ($Scenario -eq 'Run') {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
      $windows = [AutomationElement]::RootElement.FindAll([TreeScope]::Children, [Condition]::TrueCondition)
      $opened = @($windows | Where-Object { $_.Current.Name -like '* Loadout' -and
        (Get-Process -Id $_.Current.ProcessId -ErrorAction Ignore).Path -eq (Join-Path $location $exeName) })
      if ($opened.Count -eq 1) { return }
      Start-Sleep -Milliseconds 200
    } until ([DateTime]::UtcNow -ge $deadline)
    throw 'Expected one Loadout window.'
  }
  if (Get-Process 'Loadout', 'Loadout App' -ErrorAction Ignore) { throw 'Unexpected launch.' }
  if ($Scenario -eq 'Reinstall') {
    if (Test-Path -LiteralPath $link) { throw 'Deselected shortcut remains.' }
  } elseif ($Scenario -notin 'Conflict','Drain') {
    if ($shell.CreateShortcut($link).TargetPath -ne (Join-Path $location $exeName)) {
      throw 'Missing or incorrect desktop shortcut.'
    }
  }
} finally {
  if (!$wizard.HasExited) {
    Click 'Cancel'
    if (!$wizard.WaitForExit(5000)) { throw 'Could not cancel the wizard.' }
  }
  if ($Scenario -eq 'Replace') { Set-ItemProperty -LiteralPath $entry DisplayVersion $Version }
}
