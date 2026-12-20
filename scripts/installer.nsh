; Keep the assisted installer per-user and go straight to the folder picker.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Builder's stock page can append the app name after validation. Use the
; native NSIS page directly so the displayed and checked paths stay identical.
!macro customPageAfterChangeDir
  !insertmacro skipPageIfUpdated
  !define MUI_PAGE_HEADER_SUBTEXT "$loadoutDirectorySubtitle"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW hideBackButton
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE confirmInstallation
  !insertmacro MUI_PAGE_DIRECTORY
!macroend

!define LOADOUT_RUN "Software\Microsoft\Windows\CurrentVersion\Run"

; Return the original arguments in $0 only for this installation. Electron
; quotes the executable when needed. Match the entire path in either form.
!macro loadoutStartupArgs directory
  ReadRegStr $0 HKCU "${LOADOUT_RUN}" "Loadout"
  StrCpy $1 '"${directory}\Loadout.exe" '
  StrLen $2 $1
  StrCpy $3 $0 $2
  ${If} $3 != $1
    StrCpy $1 '${directory}\Loadout.exe '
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

!macro customUnInstall
  ${IfNot} ${isUpdated}
    !insertmacro loadoutStartupArgs "$INSTDIR"
    ${If} $0 != ""
      DeleteRegValue HKCU "${LOADOUT_RUN}" "Loadout"
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Loadout"
      ClearErrors
    ${EndIf}
  ${EndIf}
!macroend

!ifndef BUILD_UNINSTALLER
  !include LogicLib.nsh
  !include WordFunc.nsh
  Var previousLoadoutDir
  Var loadoutDirectorySubtitle
  Var loadoutDowngradeFrom

  ; Follow a moved installation without adding a new startup entry or
  ; changing a Task Manager disablement or a custom profile argument.
  !macro customInstall
    ${If} $previousLoadoutDir != ""
    ${AndIf} $previousLoadoutDir != $INSTDIR
      !insertmacro loadoutStartupArgs "$previousLoadoutDir"
      ${If} $0 != ""
        WriteRegStr HKCU "${LOADOUT_RUN}" "Loadout" '"$INSTDIR\Loadout.exe" $0'
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customInit
    ReadRegStr $previousLoadoutDir HKCU "Software\${APP_GUID}" InstallLocation
    ClearErrors
    ; These modes skip the directory page.
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      Call checkDestination
    ${Else}
      StrCpy $loadoutDirectorySubtitle "$(MUI_TEXT_DIRECTORY_SUBTITLE)"
      ${If} $previousLoadoutDir != ""
      ${AndIf} ${FileExists} "$previousLoadoutDir\${APP_EXECUTABLE_FILENAME}"
        ReadRegStr $0 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
        ClearErrors
        Call describeVersionChange
      ${EndIf}
    ${EndIf}
  !macroend

  ; $0 is the installed version. VersionCompare only understands dotted
  ; numbers, so show both versions without guessing the order for prereleases.
  Function describeVersionChange
    ${If} $0 == ""
      StrCpy $loadoutDirectorySubtitle "Setup will replace your current installation with Loadout ${VERSION}."
      Return
    ${ElseIf} $0 == "${VERSION}"
      StrCpy $loadoutDirectorySubtitle "Setup will reinstall Loadout ${VERSION}."
      Return
    ${EndIf}

    StrCpy $loadoutDirectorySubtitle "Setup will replace Loadout $0 with ${VERSION}."
    ${StrFilter} "$0.${VERSION}" "1" "." "" $1
    ${If} $1 == "$0.${VERSION}"
      ${VersionCompare} "$0" "${VERSION}" $1
      ${If} $1 == 1
        StrCpy $loadoutDowngradeFrom $0
        StrCpy $loadoutDirectorySubtitle "Setup will downgrade Loadout from $0 to ${VERSION}."
      ${ElseIf} $1 == 2
        StrCpy $loadoutDirectorySubtitle "Setup will upgrade Loadout from $0 to ${VERSION}."
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function confirmInstallation
    ; Ask before checkDestination can create a new folder.
    ${If} $loadoutDowngradeFrom != ""
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 \
        "Loadout $loadoutDowngradeFrom is already installed.$\r$\n$\r$\nDo you want to downgrade to Loadout ${VERSION}?" IDYES proceed
      Abort
    ${EndIf}
  proceed:
    Call checkDestination
  FunctionEnd

  Function hideBackButton
    ; The preceding install-mode page is always skipped.
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 0
  FunctionEnd

  Function checkDestination
    ; NSIS removes the entire installation directory. Only an in-place
    ; upgrade may reuse a populated folder.
    ReadRegStr $0 HKCU "Software\${APP_GUID}" InstallLocation
    StrCmp $INSTDIR $0 done
    IfFileExists "$INSTDIR\*.*" 0 writable
    System::Call 'shlwapi::PathIsDirectoryEmptyW(w "$INSTDIR") i.r0'
    StrCmp $0 1 writable
    MessageBox MB_OK|MB_ICONEXCLAMATION "This folder already contains files. Choose an empty folder for Loadout." /SD IDOK
    Abort
  writable:
    ; Check a new location before builder removes the previous installation.
    ClearErrors
    CreateDirectory "$INSTDIR"
    IfErrors denied
    GetTempFileName $0 "$INSTDIR"
    IfErrors denied
    Delete "$0"
    Return
  denied:
    MessageBox MB_OK|MB_ICONEXCLAMATION "Loadout cannot write to this folder. Choose a different folder." /SD IDOK
    Abort
  done:
  FunctionEnd
!endif
