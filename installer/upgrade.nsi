; One-time, fully offline patch for a verified per-user Vesper 0.6.0.
; No installer directory, registry cleanup, profile access or uninstaller.
Target amd64-unicode
Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "LogicLib.nsh"

Name "Vesper update"
Caption "Vesper update"
InstallButtonText "Update"
OutFile "${OUTPUT}"
SetCompressor /SOLID lzma
SetCompressorDictSize 8
CRCCheck force
ManifestDPIAware true
ManifestSupportedOS win10
ShowInstDetails nevershow
VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "Vesper"
VIAddVersionKey "CompanyName" "Vesper contributors"
VIAddVersionKey "LegalCopyright" "Copyright 2026 Vesper contributors"
VIAddVersionKey "FileDescription" "Vesper ${VER} local update"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
BrandingText "Vesper   ${VER}"

!define MUI_ICON "${SRC}/assets/vesper.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${SRC}/assets/setup-panel.bmp"
!define MUI_WELCOMEPAGE_TITLE "Update Vesper to ${VER}"
!define MUI_WELCOMEPAGE_TEXT "Close Vesper before you continue.$\r$\n$\r$\nThis one-time update works offline with Vesper 0.6.0 for Windows. It verifies your app and replaces changed program files only.$\r$\n$\r$\nYour profiles, extensions and downloads stay in place."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Vesper is up to date"
!define MUI_FINISHPAGE_TEXT "For future updates, open Settings and choose Updates. Vesper checks only when you ask."
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\Programs\Vesper Browser\Vesper.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Vesper"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Section
  SetDetailsPrint none
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${INPUT}/VesperUpdate.exe"
  File "${INPUT}/stable.v1"
  File "${INPUT}/part-*.dat"
  SetDetailsPrint textonly
  DetailPrint "Verifying Vesper and applying the update…"
  retry:
  ClearErrors
  ExecWait '"$PLUGINSDIR\VesperUpdate.exe" --one-time-update' $0
  IfErrors runerror
  ${If} $0 == 0
    SetErrorLevel 0
    Goto success
  ${ElseIf} $0 == 11
    MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "Vesper is running. Save your work, close every Vesper window, then choose Retry." /SD IDCANCEL IDRETRY retry
    Goto failed
  ${ElseIf} $0 == 17
    MessageBox MB_OK|MB_ICONINFORMATION "You already have this version of Vesper or a newer one. Use Settings > Updates for future releases." /SD IDOK
  ${ElseIf} $0 == 18
    MessageBox MB_OK|MB_ICONINFORMATION "Another Vesper setup or update is in progress. Try again after it finishes." /SD IDOK
  ${ElseIf} $0 == 15
    MessageBox MB_OK|MB_ICONEXCLAMATION "An application file is in use. Close Vesper and run this update again to recover." /SD IDOK
  ${ElseIf} $0 == 14
    MessageBox MB_OK|MB_ICONEXCLAMATION "Vesper couldn't write the update. Check disk space and permissions, then try again." /SD IDOK
  ${ElseIf} $0 == 12
    MessageBox MB_OK|MB_ICONSTOP "The update signature or file list could not be verified. The update stopped." /SD IDOK
  ${Else}
    MessageBox MB_OK|MB_ICONEXCLAMATION "The existing Vesper 0.6.0 installation could not be verified. The update stopped. Error $0." /SD IDOK
  ${EndIf}
  Goto failed
  runerror:
    StrCpy $0 20
    MessageBox MB_OK|MB_ICONSTOP "Windows couldn't start the Vesper update." /SD IDOK
  failed:
    SetErrorLevel $0
    Quit
  success:
SectionEnd
