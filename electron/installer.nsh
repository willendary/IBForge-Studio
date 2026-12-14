; IBForge Studio — Custom NSIS Installer Hooks (#55)
; Preserves stable AppUserModelID, taskbar pin compatibility on in-place upgrades,
; and cleanly associates .sql / .fdb / .gdb files without breaking pinned shortcuts.

!macro customHeader
  !define IBFORGE_AUMID "com.ibforgestudio.app"
!macroend

!macro customInit
  ; Ensure in-place updates reuse the existing installation directory so Windows
  ; keeps pinned taskbar shortcuts pointing to the same executable path.
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "InstallLocation"
  StrCmp $R0 "" +2
    StrCpy $INSTDIR $R0
!macroend

!macro customInstall
  ; Register consistent AppUserModelID for Start Menu / Taskbar shortcuts
  WriteRegStr HKCU "Software\Classes\AppUserModelId\${IBFORGE_AUMID}" "DisplayName" "IBForge Studio"
  WriteRegStr HKCU "Software\Classes\AppUserModelId\${IBFORGE_AUMID}" "IconUri" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

  ; File associations under HKCU (no elevation required for per-user upgrades)
  WriteRegStr HKCU "Software\Classes\IBForgeStudio.SQL" "" "IBForge Studio SQL Script"
  WriteRegStr HKCU "Software\Classes\IBForgeStudio.SQL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\IBForgeStudio.SQL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  WriteRegStr HKCU "Software\Classes\IBForgeStudio.FDB" "" "Firebird Database (IBForge Studio)"
  WriteRegStr HKCU "Software\Classes\IBForgeStudio.FDB\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\IBForgeStudio.FDB\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; Register OpenWithProgids so we integrate cleanly without hijacking existing tools
  WriteRegStr HKCU "Software\Classes\.sql\OpenWithProgids" "IBForgeStudio.SQL" ""
  WriteRegStr HKCU "Software\Classes\.ddl\OpenWithProgids" "IBForgeStudio.SQL" ""
  WriteRegStr HKCU "Software\Classes\.psql\OpenWithProgids" "IBForgeStudio.SQL" ""
  WriteRegStr HKCU "Software\Classes\.fdb\OpenWithProgids" "IBForgeStudio.FDB" ""
  WriteRegStr HKCU "Software\Classes\.gdb\OpenWithProgids" "IBForgeStudio.FDB" ""
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\${IBFORGE_AUMID}"
  DeleteRegKey HKCU "Software\Classes\IBForgeStudio.SQL"
  DeleteRegKey HKCU "Software\Classes\IBForgeStudio.FDB"
  DeleteRegValue HKCU "Software\Classes\.sql\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.ddl\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.psql\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.fdb\OpenWithProgids" "IBForgeStudio.FDB"
  DeleteRegValue HKCU "Software\Classes\.gdb\OpenWithProgids" "IBForgeStudio.FDB"
!macroend
