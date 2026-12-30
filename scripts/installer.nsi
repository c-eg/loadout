; Builder names the default folder and uninstaller after the executable.
; Keep the names that releases with Loadout.exe used.
!undef APP_FILENAME
!define APP_FILENAME "${PRODUCT_NAME}"
!include "common.nsh"
!undef UNINSTALL_FILENAME
!define UNINSTALL_FILENAME "Uninstall ${PRODUCT_NAME}.exe"
!include "MUI2.nsh"
!undef INSTALL_MODE_PER_ALL_USERS_REQUIRED
!include "multiUser.nsh"
!include "WordFunc.nsh"
!include "installer.nsh"
; Import only the builder instance mutex, without its process-killing plug-in.
!macro customCheckAppRunning
!macroend
!include "allowOnlyOneInstallerInstance.nsh"

RequestExecutionLevel user
ShowUninstDetails nevershow
Var appExe
Var previous
Var previousExe
Var action
Var versions
Var downgrade
Var explanation
Var cleanupResult
Var interactive
Var desktopState
Var deleteData
Var deleteBox

!define LOADOUT_RUN "Software\Microsoft\Windows\CurrentVersion\Run"

; Return the original arguments in $0 only for this installation. Electron
; quotes the executable when needed. Match the entire path in either form.
!macro loadoutStartupArgs executable
  ReadRegStr $0 HKCU "${LOADOUT_RUN}" "Loadout"
  StrCpy $1 '"${executable}" '
  StrLen $2 $1
  StrCpy $3 $0 $2
  ${If} $3 != $1
    StrCpy $1 '${executable} '
    StrLen $2 $1
    StrCpy $3 $0 $2
  ${EndIf}
  ${If} $3 == $1
    StrCpy $0 $0 "" $2
  ${Else}
    StrCpy $0 ""
  ${EndIf}
  ClearErrors
!macroend

!macro prepareHelper
  InitPluginsDir
  File "/oname=$PLUGINSDIR\Setup.exe" "${PROJECT_DIR}\out\setup\Setup.exe"
  StrCpy $interactive 0
!macroend

!macro requireSuccess
  ${If} $0 != 0
    ${If} ${Silent}
      SetErrorLevel $0
      Quit
    ${EndIf}
    Abort
  ${EndIf}
!macroend

!define MUI_PAGE_HEADER_TEXT "$action Loadout"
!define MUI_PAGE_HEADER_SUBTEXT "$versions"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$explanation"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW showLocation
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE confirmInstallation
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "Loadout is ready"
!define MUI_FINISHPAGE_TEXT "Loadout ${VERSION} is installed. You can open it from Start."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW showFinish
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE finishInstallation
!define MUI_FINISHPAGE_RUN "$appExe"
!define MUI_FINISHPAGE_RUN_TEXT "Run Loadout"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION createDesktopShortcut
!define MUI_FINISHPAGE_LINK "View release notes"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/c-eg/loadout/releases/tag/v${VERSION}"
!insertmacro MUI_PAGE_FINISH

!define MUI_WELCOMEPAGE_TITLE "Uninstall Loadout"
!define MUI_WELCOMEPAGE_TEXT "By default, your Library and settings stay on this computer.$\r$\n$\r$\nSkills in AI tools always stay in place. Deleting your data removes tracking. These copies appear under Added outside Loadout when you turn the switches back on.$\r$\n$\r$\nGitHub CLI stays signed in."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.showOptions
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.confirmRemoval
!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Loadout was removed"
!define MUI_FINISHPAGE_TEXT "$cleanupResult"
!insertmacro MUI_UNPAGE_FINISH
!insertmacro addLangs

Function .onInit
  SectionSetSize 0 ${APP_64_UNPACKED_SIZE}
  !insertmacro prepareHelper
  !insertmacro check64BitAndSetRegView
  !insertmacro ALLOW_ONLY_ONE_INSTALLER_INSTANCE
  StrCpy $hasPerUserInstallation 1
  StrCpy $hasPerMachineInstallation 0
  !insertmacro setInstallModePerUser
  ReadRegStr $previous HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $0 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  StrCpy $explanation "Choose a writable folder for Loadout. Setup preserves your Library, settings and Skills."
  StrCpy $versions "Version ${VERSION}"
  StrCpy $action "Install"
  ${If} $previous != ""
    ; Releases up to 0.3.0 installed Loadout.exe. The registered icon tells
    ; which name this installation uses.
    ReadRegStr $1 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
    StrCpy $previousExe "$previous\Loadout.exe"
    ${If} $1 == "$previous\Loadout App.exe,0"
      StrCpy $previousExe "$previous\Loadout App.exe"
    ${EndIf}
    Call describeVersionChange
  ${EndIf}
  ClearErrors
  ${If} ${Silent}
    Call confirmInstallation
  ${EndIf}
FunctionEnd

Function describeVersionChange
  StrCpy $action "Replace"
  ${If} $0 != ""
    StrCpy $versions "$0 → ${VERSION}"
    ${If} $0 S== "${VERSION}"
      StrCpy $action "Reinstall"
      StrCpy $versions "Version ${VERSION}"
    ${Else}
      ${StrFilter} "$0.${VERSION}" "1" "." "" $1
      ${If} $1 == "$0.${VERSION}"
        ${VersionCompare} "$0" "${VERSION}" $1
        ${If} $1 == 1
          StrCpy $action "Downgrade"
          StrCpy $downgrade $0
          StrCpy $explanation "Setup preserves your Library, settings and Skills. Older releases may not understand newer settings or data formats."
        ${ElseIf} $1 == 2
          StrCpy $action "Upgrade"
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
  IfFileExists "$previousExe" +2
    StrCpy $action "Repair"
FunctionEnd

Function showLocation
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$action"
FunctionEnd

Function confirmInstallation
  ${If} $downgrade != ""
  ${AndIfNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 \
      "Downgrade Loadout from $downgrade to ${VERSION}?$\r$\n$\r$\nOlder releases may not understand newer settings or data formats." IDYES proceed
    Abort
  ${EndIf}
  proceed:
  ${IfNot} ${Silent}
    HideWindow
    StrCpy $interactive 1
  ${EndIf}
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\Setup.exe" $interactive validate "$previousExe" "$INSTDIR"' $0
  ${IfNot} ${Silent}
    BringToFront
  ${EndIf}
  !insertmacro requireSuccess
FunctionEnd

!macro inspectShortcut executable
  StrCpy $desktopState 2
  ExecWait '"$PLUGINSDIR\Setup.exe" 0 shortcut "$DESKTOP\Loadout.lnk" "${executable}"' $desktopState
!macroend

Function showFinish
  !insertmacro inspectShortcut "$previousExe"
  ${If} $desktopState == 1
    ${NSD_Check} $mui.FinishPage.ShowReadme
  ${ElseIf} $desktopState != 0
    EnableWindow $mui.FinishPage.ShowReadme 0
    ${NSD_SetText} $mui.FinishPage.Text "Loadout ${VERSION} is installed. An existing desktop item named Loadout uses a different destination or launch options. Setup left it unchanged."
  ${EndIf}
FunctionEnd

Function finishInstallation
  ${NSD_GetState} $mui.FinishPage.ShowReadme $0
  ${If} $0 == ${BST_UNCHECKED}
    !insertmacro inspectShortcut "$previousExe"
    ${If} $desktopState == 1
      Delete "$DESKTOP\Loadout.lnk"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function createDesktopShortcut
  !insertmacro inspectShortcut "$previousExe"
  ${If} $desktopState == 0
  ${OrIf} $desktopState == 1
    CreateShortcut "$DESKTOP\Loadout.lnk" "$appExe"
    WinShell::SetLnkAUMI "$DESKTOP\Loadout.lnk" "${APP_ID}"
  ${EndIf}
FunctionEnd

Section "Install"
  SetOutPath "$PLUGINSDIR\payload"
  SetCompress off
  !insertmacro x64_app_files
  SetCompress auto
  Nsis7z::Extract "$PLUGINSDIR\app-64.7z"
  WriteUninstaller "$OUTDIR\Remove.exe"
  File "/oname=${UNINSTALL_FILENAME}" "${PROJECT_DIR}\out\setup\Setup.exe"
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\Setup.exe" $interactive install "$previousExe" "$INSTDIR" "$OUTDIR" "${APP_EXECUTABLE_FILENAME}"' $0
  ${If} $0 != 0
    SetErrorLevel $0
    Quit
  ${EndIf}
  SetOutPath "$INSTDIR"
  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  !insertmacro registryAddInstallInfo
  CreateShortCut "$SMPROGRAMS\Loadout.lnk" "$appExe"
  WinShell::SetLnkAUMI "$SMPROGRAMS\Loadout.lnk" "${APP_ID}"
  ${If} $previousExe != ""
  ${AndIf} $previousExe != $appExe
    !insertmacro loadoutStartupArgs "$previousExe"
    ${If} $0 != ""
      WriteRegStr HKCU "${LOADOUT_RUN}" "Loadout" '"$appExe" $0'
    ${EndIf}
  ${EndIf}
  ExecWait '"$PLUGINSDIR\Setup.exe" 0 store "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"' $0
  ${If} ${Silent}
    !insertmacro inspectShortcut "$previousExe"
    ${If} $desktopState == 1
      Call createDesktopShortcut
    ${EndIf}
    ${If} ${isForceRun}
      ${If} ${isUpdated}
        Exec '"$appExe" --updated'
      ${Else}
        Exec '"$appExe"'
      ${EndIf}
    ${EndIf}
  ${EndIf}
SectionEnd

Function un.onInit
  !insertmacro check64BitAndSetRegView
  !insertmacro prepareHelper
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONEXCLAMATION "This copy of Loadout is no longer registered. Uninstall the current copy from Windows Settings." /SD IDOK
    ExecWait '"$PLUGINSDIR\Setup.exe" 0 failed'
    SetErrorLevel 1
    Quit
  ${EndIf}
  StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ; Setup up to 0.2.0 would overwrite a Loadout.exe that is not ours.
  ${If} ${isUpdated}
  ${AndIf} $appExe != "$INSTDIR\Loadout.exe"
  ${AndIf} ${FileExists} "$INSTDIR\Loadout.exe"
    ExecWait '"$PLUGINSDIR\Setup.exe" 0 failed'
    SetErrorLevel 1
    Quit
  ${EndIf}
  StrCpy $deleteData 0
  ${If} ${isUpdated}
    SetSilent silent
  ${EndIf}
  ${If} ${Silent}
    Call un.confirmRemoval
  ${EndIf}
FunctionEnd

Function un.showOptions
  ${NSD_CreateCheckbox} 120u 179u 195u 14u "Also delete my Loadout data"
  Pop $deleteBox
  SetCtlColors $deleteBox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Uninstall"
FunctionEnd

Function un.confirmRemoval
  ${IfNot} ${Silent}
    ${NSD_GetState} $deleteBox $deleteData
    ${If} $deleteData == 1
      MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONEXCLAMATION \
        "Permanently delete your default Loadout data? Skills stored only in your Library will be lost.$\r$\n$\r$\nThis deletes settings and tracking records. Skills in AI tools will remain, and GitHub CLI stays signed in." IDYES confirmed
      ${NSD_Uncheck} $deleteBox
      StrCpy $deleteData 0
      Abort
    ${EndIf}
    confirmed:
    HideWindow
    StrCpy $interactive 1
  ${EndIf}
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\Setup.exe" $interactive shutdown "$appExe"' $0
  ${IfNot} ${Silent}
    BringToFront
    ${If} $0 != 0
      ${NSD_Uncheck} $deleteBox
      StrCpy $deleteData 0
      Abort
    ${EndIf}
  ${EndIf}
  !insertmacro requireSuccess
FunctionEnd

!macro cleanup kind folder
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\Setup.exe" $interactive ${kind} "${folder}"' $0
  ${If} $0 != 0
    StrCpy $cleanupResult "Some files remain. Check the folders reported during cleanup."
  ${EndIf}
!macroend

Section "Uninstall"
  SetOutPath $TEMP
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\Setup.exe" $interactive remove "$appExe"' $0
  ${If} $0 != 0
    SetErrorLevel $0
    Quit
  ${EndIf}
  ; Setup up to 0.2.0 invokes this uninstaller, then restores Loadout.exe
  ; without updating the startup entry or desktop shortcut.
  ${If} ${isUpdated}
    !insertmacro loadoutStartupArgs "$appExe"
    ${If} $0 != ""
      WriteRegStr HKCU "${LOADOUT_RUN}" "Loadout" '"$INSTDIR\Loadout.exe" $0'
    ${EndIf}
    ExecWait '"$PLUGINSDIR\Setup.exe" 0 retarget "$DESKTOP\Loadout.lnk" "$appExe" "$INSTDIR\Loadout.exe"'
    ExecWait '"$PLUGINSDIR\Setup.exe" 0 done "$INSTDIR"'
    SetErrorLevel 0
    Quit
  ${EndIf}
  !insertmacro inspectShortcut "$appExe"
  ${If} $desktopState == 1
    Delete "$DESKTOP\Loadout.lnk"
  ${EndIf}
  Delete "$SMPROGRAMS\Loadout.lnk"
  !insertmacro loadoutStartupArgs "$appExe"
  ${If} $0 != ""
    DeleteRegValue HKCU "${LOADOUT_RUN}" "Loadout"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Loadout"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTALL_REGISTRY_KEY}"
  DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"
  StrCpy $cleanupResult "Your Loadout profile and Skills in AI tools were kept."
  ${If} $deleteData == 1
    StrCpy $cleanupResult "Your default Loadout profile was deleted. Skills in AI tools were kept."
    !insertmacro cleanup profile "$APPDATA\Loadout Desktop"
  ${EndIf}
  !insertmacro cleanup cache "$LOCALAPPDATA\loadout-updater"
  ExecWait '"$PLUGINSDIR\Setup.exe" 0 done "$INSTDIR"'
  SetErrorLevel 0
SectionEnd
