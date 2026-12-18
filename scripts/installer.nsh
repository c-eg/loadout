; Keep the assisted installer per-user and go straight to the folder picker.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; Builder's stock page can append the app name after validation. Use the
; native NSIS page directly so the displayed and checked paths stay identical.
!macro customPageAfterChangeDir
  !insertmacro skipPageIfUpdated
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW hideBackButton
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE checkDestination
  !insertmacro MUI_PAGE_DIRECTORY
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customInit
    ; These modes skip the directory page.
    ${If} ${Silent}
    ${OrIf} ${isUpdated}
      Call checkDestination
    ${EndIf}
  !macroend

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
