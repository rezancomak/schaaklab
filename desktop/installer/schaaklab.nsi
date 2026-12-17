; Schaaklab setup for Windows (NSIS 3, built on Linux with makensis by scripts/package-win.mjs).
; Installs for the current user only: no administrator rights, into %LOCALAPPDATA%\Programs\Schaaklab,
; with shortcuts on the desktop and in the Start menu and an entry in Settings > Apps for uninstalling.
; Games and progress are not in the install folder but in %APPDATA%\Schaaklab, so they survive an update
; or an uninstall.
;
; The app updates itself by running this setup as  Schaaklab-Setup-x.y.z.exe /S /UPDATE : silently, it waits until
; the app has closed (at most about half a minute), installs over it and opens it again. If the files stay in
; use, it stops and opens the version that is still installed.
;
; makensis -DVERSION=1.0.0 -DSRC=<packaged app folder> -DICON=<icon.ico> -DOUTFILE=<setup.exe> schaaklab.nsi

Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user

!ifndef VERSION
  !error "VERSION is not defined"
!endif
!define APP "Schaaklab"
!define EXE "Schaaklab.exe"
!define UNINSTALLER "Uninstall Schaaklab.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Schaaklab"

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
BrandingText "${APP} ${VERSION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "${APP}"
VIAddVersionKey "LegalCopyright" "GPL-3.0-or-later"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Var Updating   ; 1: started by the app itself to update (/UPDATE, together with /S)

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install ${APP}"
!define MUI_WELCOMEPAGE_TEXT "${APP} analyses your own chess games with Stockfish, rates every move, shows where you lose points and turns your mistakes into puzzles.$\r$\n$\r$\nIt installs for you only and does not need administrator rights. If ${APP} is already installed, it is updated; your games stay where they are.$\r$\n$\r$\nClick Install to continue."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "${APP} is installed"
!define MUI_FINISHPAGE_TEXT "You find ${APP} on your desktop and in the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${APP} now"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; An open Schaaklab window locks its files: ask to close it first.
!macro CLOSE_FIRST un
Function ${un}CloseFirst
  again:
    FindWindow $0 "Chrome_WidgetWin_1" "${APP}"
    StrCmp $0 0 done
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${APP} is open. Close it, then click Retry." /SD IDCANCEL IDRETRY again
    Abort
  done:
FunctionEnd
!macroend
!insertmacro CLOSE_FIRST ""
!insertmacro CLOSE_FIRST "un."

Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $Updating 1
  ${EndIf}
FunctionEnd

; Updating: the app has just quit to make way. Wait until its window is gone and its program file can be
; written again (no Schaaklab process left), 120 x 250 ms at most.
Function WaitForApp
  StrCpy $1 0
  again:
    FindWindow $0 "Chrome_WidgetWin_1" "${APP}"
    StrCmp $0 0 0 busy
    IfFileExists "$INSTDIR\${EXE}" 0 done
    ClearErrors
    FileOpen $2 "$INSTDIR\${EXE}" a
    IfErrors busy
    FileClose $2
    Goto done
  busy:
    IntOp $1 $1 + 1
    IntCmp $1 120 gaveup 0 gaveup
    Sleep 250
    Goto again
  gaveup:
    Abort
  done:
FunctionEnd

Function .onInstSuccess
  ${If} $Updating == 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Function .onInstFailed
  ${If} $Updating == 1
  ${AndIf} ${FileExists} "$INSTDIR\${EXE}"
  ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Section "Install"
  ${If} $Updating == 1
    Call WaitForApp
  ${Else}
    Call CloseFirst
  ${EndIf}
  SetOutPath "$INSTDIR"
  ; replace an earlier version completely (games and progress live in %APPDATA%\Schaaklab)
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  ; an update leaves a desktop shortcut away that the user has removed
  ${If} $Updating != 1
  ${OrIf} ${FileExists} "$DESKTOP\${APP}.lnk"
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  Call un.CloseFirst
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  ; only the folder Schaaklab installed itself
  IfFileExists "$INSTDIR\${EXE}" 0 +2
    RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
