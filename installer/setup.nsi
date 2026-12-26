; Vesper desktop installer. The small and full versions produce the same
; files and share one profile-preserving upgrade and uninstall path.
Target amd64-unicode
Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "FileFunc.nsh"
!include "${WORK}/files.nsh"

!define NAME "Vesper Browser"
!define TARGET "$LOCALAPPDATA\Programs\Vesper Browser"
!define STAGE "$LOCALAPPDATA\Programs\Vesper Browser.installing"
!define BACKUP "$LOCALAPPDATA\Programs\Vesper Browser.previous"
!define ROOTKEY "Software\Clients\StartMenuInternet\VesperGecko"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Vesper.Gecko.Desktop"
!define PROG "Software\Classes\Vesper.Gecko"
!define ID "Vesper.Gecko"
!define STAMP "Vesper Desktop staged install v1"
Name "${NAME}"
OutFile "${OUTPUT}"
InstallDir "${TARGET}"
!ifdef BUNDLED
  ; The upstream runtime is already compressed. Keep its original bytes
  ; inside the offline package, then use the same verified extraction path.
  SetCompressor lzma
!else
  SetCompressor /SOLID lzma
!endif
SetCompressorDictSize 16
SetDatablockOptimize on
CRCCheck force
ManifestDPIAware true
ManifestSupportedOS win10
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "Vesper"
VIAddVersionKey "CompanyName" "Vesper contributors"
VIAddVersionKey "LegalCopyright" "Copyright 2026 Vesper contributors"
VIAddVersionKey "FileDescription" "Vesper Browser Setup"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
BrandingText "Vesper   ${VER}"

!define MUI_ICON "${SRC}/assets/vesper.ico"
!define MUI_UNICON "${SRC}/assets/vesper.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${SRC}/assets/setup-panel.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${SRC}/assets/setup-panel.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Vesper"
!ifdef BUNDLED
  !define ORIGIN "Everything needed for installation is included in this file."
!else ifdef WEB
  !define ORIGIN "Setup reuses matching files from an installed copy of Vesper. A fresh install or repair downloads and verifies 93 MB from archive.mozilla.org."
!else
  !define ORIGIN "Everything needed for installation is included in this file."
!endif
!define MUI_WELCOMEPAGE_TEXT "Close Vesper before setup. Open Vesper Browser from Start when installation finishes.$\r$\n$\r$\n${ORIGIN}$\r$\n$\r$\nYour Vesper profile stays in place. Check for browser updates manually in Settings."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Vesper is ready"
!define MUI_FINISHPAGE_TEXT "Open Vesper Browser from the Start menu any time.$\r$\n$\r$\nYou can import your bookmarks and tabs during setup or later in Settings."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Vesper.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Vesper"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Add a desktop shortcut"
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Remove Vesper Browser from this account? Your bookmarks, extensions, settings and other profile data will stay on this computer."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Var SetupLock
Var HasPrevious
Var FailedMessage

!macro PlainDirectory dir invalid
  System::Call 'kernel32::GetFileAttributesW(w "${dir}")i.r8'
  ${If} $8 != -1
    IntOp $8 $8 & 0x400
    ${If} $8 != 0
      Goto ${invalid}
    ${EndIf}
  ${EndIf}
!macroend

!macro RequireStamp dir invalid
  ClearErrors
  FileOpen $6 "${dir}\VesperSetup.stage" r
  IfErrors ${invalid}
  FileRead $6 $7
  FileClose $6
  StrCmp $7 "${STAMP}" +2
  Goto ${invalid}
!macroend

!macro SetupSingleton
  System::Call 'kernel32::CreateMutexW(p0,i0,w "Local\Vesper.Gecko.Setup")p.r0 ?e'
  Pop $1
  StrCpy $SetupLock $0
  ${If} $1 == 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "Vesper Setup is already running." /SD IDOK
    SetErrorLevel 4
    Abort
  ${EndIf}
!macroend

!macro CheckInUse
  retryCheck:
  System::Call 'kernel32::OpenMutexW(i 0x100000,i 0,w "Local\Vesper.Gecko.Desktop.InUse")p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    Goto busy
  ${EndIf}
  IfFileExists "$INSTDIR\Core\Vesper.exe" 0 unused
  ClearErrors
  FileOpen $0 "$INSTDIR\Core\Vesper.exe" a
  IfErrors busy
  FileClose $0
  Goto unused
  busy:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close all Vesper Browser windows, then choose Retry." /SD IDCANCEL IDRETRY retryCheck
    SetErrorLevel 5
    Abort
  unused:
!macroend

Function .onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${TARGET}"
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "Vesper needs a 64-bit edition of Windows 10 or later." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro SetupSingleton
  ; Recover the previous installation if Windows interrupted the swap.
  IfFileExists "$INSTDIR\*.*" alreadyHere
  IfFileExists "${BACKUP}\Vesper.txt" 0 alreadyHere
  !insertmacro CheckFolders "${BACKUP}" alreadyHere
  !insertmacro PlainDirectory "$INSTDIR" alreadyHere
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  StrCmp $0 "$INSTDIR" 0 alreadyHere
  Rename "${BACKUP}" "$INSTDIR"
  alreadyHere:
FunctionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  !insertmacro SetupSingleton
  StrCmp $INSTDIR "${TARGET}" 0 invalid
  !insertmacro CheckFolders "$INSTDIR" invalid
  IfFileExists "$INSTDIR\Vesper.txt" 0 invalid
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  StrCmp $0 "$INSTDIR" found
  invalid:
    MessageBox MB_OK|MB_ICONSTOP "This folder does not appear to be a Vesper Browser installation." /SD IDOK
    SetErrorLevel 6
    Abort
  found:
FunctionEnd

Function DesktopShortcut
  ExecWait '"$INSTDIR\Vesper.exe" --desktop-link' $0
  ${If} $0 != 0
    CreateShortCut "$DESKTOP\Vesper Browser.lnk" "$INSTDIR\Vesper.exe" "" "$INSTDIR\Vesper.exe" 0
  ${EndIf}
FunctionEnd

Section "Vesper" Install
  StrCpy $HasPrevious 0
  StrCpy $FailedMessage "An unexpected folder is using the Vesper installation path. Check for extra files in Vesper Browser, Vesper Browser.installing or Vesper Browser.previous in $LOCALAPPDATA\Programs."
  !insertmacro CheckFolders "$INSTDIR" stopBeforeStage
  !insertmacro CheckFolders "${STAGE}" stopBeforeStage
  !insertmacro CheckFolders "${BACKUP}" stopBeforeStage
  !insertmacro CheckInUse
  ; A power loss can leave a partly extracted application. Only clean a
  ; staging tree bearing our own stamp, and only remove the known files.
  IfFileExists "${STAGE}\*.*" 0 checkSwap
  !insertmacro RequireStamp "${STAGE}" stopBeforeStage
  !insertmacro ClearVesper "${STAGE}"
  IfFileExists "${STAGE}\*.*" stopBeforeStage
  checkSwap:
  ; Windows may also have stopped just after both renames completed.
  IfFileExists "${BACKUP}\*.*" 0 checkInstalled
  !insertmacro RequireStamp "$INSTDIR" stopBeforeStage
  IfFileExists "$INSTDIR\Vesper.txt" 0 stopBeforeStage
  IfFileExists "${BACKUP}\Vesper.txt" 0 stopBeforeStage
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  StrCmp $0 "$INSTDIR" 0 stopBeforeStage
  !insertmacro ClearVesper "${BACKUP}"
  IfFileExists "${BACKUP}\*.*" stopBeforeStage
  checkInstalled:
  IfFileExists "$INSTDIR\*.*" 0 ready
  IfFileExists "$INSTDIR\Vesper.txt" 0 stopBeforeStage
  ReadRegStr $0 HKCU "${UNKEY}" "InstallLocation"
  StrCmp $0 "$INSTDIR" installed
  ; First installation interrupted before writing the uninstall key.
  !insertmacro RequireStamp "$INSTDIR" stopBeforeStage
  installed:
  StrCpy $HasPrevious 1
  ready:
  StrCpy $FailedMessage "Windows could not prepare the installation. Check your disk space and try again."
  SetDetailsPrint textonly
  DetailPrint "Preparing Vesper..."
  SetDetailsPrint none
  SetOverwrite off
  ClearErrors
  SetOutPath "${STAGE}"
  IfErrors stopBeforeStage
  FileOpen $6 "${STAGE}\VesperSetup.stage" w
  IfErrors failed
  FileWrite $6 "${STAMP}"
  FileClose $6
  IfErrors failed
  !ifdef WEB
    File /r "${WORK}/web/files/*"
    IfErrors failed
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "${WORK}/web/data/Prepare.exe"
    File "${WORK}/web/data/browser.dat"
    File "${WORK}/web/data/toolkit.dat"
    IfErrors failed
    !ifdef BUNDLED
      SetCompress off
      File "/oname=runtime.bin" "${BUNDLED}"
      SetCompress auto
      IfErrors failed
    !endif
    SetDetailsPrint textonly
    DetailPrint "Preparing and verifying Vesper's browser engine..."
    SetDetailsPrint none
    !ifdef BUNDLED
      ExecWait '"$PLUGINSDIR\Prepare.exe" "${STAGE}" "@bundled" "$mui.InstFilesPage"' $0
    !else
      ${If} $HasPrevious == 1
        ExecWait '"$PLUGINSDIR\Prepare.exe" "${STAGE}" "$EXEDIR" "$mui.InstFilesPage" "$INSTDIR"' $0
      ${Else}
        ExecWait '"$PLUGINSDIR\Prepare.exe" "${STAGE}" "$EXEDIR" "$mui.InstFilesPage"' $0
      ${EndIf}
    !endif
    IfErrors failed
    ${If} $0 != 0
      StrCpy $FailedMessage "Unable to verify or prepare the browser engine. Use the full offline Vesper installer. Error $0."
      ${If} $0 == 11
        StrCpy $FailedMessage "The engine download did not finish. Check your connection or use the full offline Vesper installer."
      ${ElseIf} $0 == 12
        StrCpy $FailedMessage "The engine file does not match the required release. Use the full offline Vesper installer."
      ${EndIf}
      Goto failed
    ${EndIf}
  !else
    SetDetailsPrint textonly
    DetailPrint "Installing Vesper..."
    SetDetailsPrint none
    File /r "${WORK}/application/*"
    IfErrors failed
  !endif
  SetOverwrite on
  SetDetailsPrint textonly
  DetailPrint "Adding Vesper to the Start menu..."
  SetDetailsPrint none
  SetOutPath "$TEMP"
  WriteUninstaller "${STAGE}\Uninstall.exe"
  IfErrors failed
  StrCpy $FailedMessage "Windows could not replace the application files. Close all Vesper windows and try again."
  ${If} $HasPrevious == 1
    ClearErrors
    Rename "$INSTDIR" "${BACKUP}"
    IfErrors failed
  ${EndIf}
  ClearErrors
  Rename "${STAGE}" "$INSTDIR"
  IfErrors rollback
  SetOutPath "$INSTDIR"

  ; Offer Windows handlers. The Windows Default apps chooser controls the
  ; actual default. Never write to UserChoice or Chromium's registrations.
  WriteRegStr HKCU "${PROG}.HTML" "" "Vesper Web Document"
  WriteRegStr HKCU "${PROG}.HTML\DefaultIcon" "" '"$INSTDIR\Vesper.exe",0'
  WriteRegStr HKCU "${PROG}.HTML\shell\open\command" "" '"$INSTDIR\Vesper.exe" --open "%1"'
  WriteRegStr HKCU "${PROG}.URL" "" "Vesper URL"
  WriteRegStr HKCU "${PROG}.URL" "URL Protocol" ""
  WriteRegStr HKCU "${PROG}.URL\DefaultIcon" "" '"$INSTDIR\Vesper.exe",0'
  WriteRegStr HKCU "${PROG}.URL\shell\open\command" "" '"$INSTDIR\Vesper.exe" --open "%1"'
  WriteRegStr HKCU "${ROOTKEY}" "" "${NAME}"
  WriteRegStr HKCU "${ROOTKEY}\DefaultIcon" "" '"$INSTDIR\Vesper.exe",0'
  WriteRegStr HKCU "${ROOTKEY}\shell\open\command" "" '"$INSTDIR\Vesper.exe"'
  WriteRegStr HKCU "${ROOTKEY}\Capabilities" "ApplicationName" "${NAME}"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities" "ApplicationDescription" "Browse the web with Vesper."
  WriteRegStr HKCU "${ROOTKEY}\Capabilities" "ApplicationIcon" '"$INSTDIR\Vesper.exe",0'
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\StartMenu" "StartMenuInternet" "VesperGecko"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\FileAssociations" ".htm" "${ID}.HTML"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\FileAssociations" ".html" "${ID}.HTML"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\FileAssociations" ".xhtml" "${ID}.HTML"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\URLAssociations" "http" "${ID}.URL"
  WriteRegStr HKCU "${ROOTKEY}\Capabilities\URLAssociations" "https" "${ID}.URL"
  WriteRegStr HKCU "Software\RegisteredApplications" "${NAME}" "${ROOTKEY}\Capabilities"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" '"$INSTDIR\Vesper.exe",0'
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Vesper contributors"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
  ExecWait '"$INSTDIR\Vesper.exe" --start-link' $0
  ${If} $0 != 0
    CreateShortCut "$SMPROGRAMS\Vesper Browser.lnk" "$INSTDIR\Vesper.exe" "" "$INSTDIR\Vesper.exe" 0
  ${EndIf}
  ${If} $HasPrevious == 1
    !insertmacro ClearVesper "${BACKUP}"
  ${EndIf}
  Delete "$INSTDIR\VesperSetup.stage"
  System::Call 'shell32::SHChangeNotify(i 0x08000000,i 0,p 0,p 0)'
  SetErrorLevel 0
  Goto done

  rollback:
    ${If} $HasPrevious == 1
      Rename "${BACKUP}" "$INSTDIR"
    ${EndIf}
  failed:
    SetOutPath "$TEMP"
    !insertmacro ClearVesper "${STAGE}"
  stopBeforeStage:
    SetErrorLevel 7
    MessageBox MB_OK|MB_ICONSTOP "$FailedMessage" /SD IDOK
    Abort
  done:
SectionEnd

Section "Uninstall"
  !insertmacro CheckInUse
  Delete "$SMPROGRAMS\Vesper Browser.lnk"
  Delete "$DESKTOP\Vesper Browser.lnk"
  DeleteRegKey HKCU "${PROG}.URL"
  DeleteRegKey HKCU "${PROG}.HTML"
  DeleteRegKey HKCU "${ROOTKEY}"
  DeleteRegValue HKCU "Software\RegisteredApplications" "${NAME}"
  DeleteRegKey HKCU "${UNKEY}"
  SetOutPath "$TEMP"
  !insertmacro ClearVesper "$INSTDIR"
  System::Call 'shell32::SHChangeNotify(i 0x08000000,i 0,p 0,p 0)'
  SetErrorLevel 0
SectionEnd
