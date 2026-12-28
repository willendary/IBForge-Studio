; IBForge Studio — Custom NSIS Installer Hooks (#55)
; Preserves stable AppUserModelID, taskbar pin compatibility on in-place upgrades,
; and cleanly associates .sql / .fdb / .gdb files without breaking pinned shortcuts.

!macro customHeader
  !define IBFORGE_AUMID "${APP_ID}"
  !define IBFORGE_LEGACY_AUMID "com.ibforgestudio.app"
!macroend

!macro customInit
  ; Respect explicit /D=<dir> passed by the updater or user command line.
  ; initMultiUser already loads ${INSTALL_REGISTRY_KEY}\InstallLocation into $INSTDIR.
  ; Only fall back to legacy Uninstall\InstallLocation if INSTALL_REGISTRY_KEY is missing.
  !insertmacro GetDParameter $R1
  ${if} $R1 == ""
    ReadRegStr $R2 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${if} $R2 == ""
      ReadRegStr $R0 HKCU "${UNINSTALL_REGISTRY_KEY}" "InstallLocation"
      ${if} $R0 == ""
        ReadRegStr $R0 HKLM "${UNINSTALL_REGISTRY_KEY}" "InstallLocation"
      ${endif}
      ${if} $R0 != ""
        StrCpy $INSTDIR $R0
      ${endif}
    ${endif}
  ${endif}
!macroend

!macro customInstall
  ; Register consistent AppUserModelID matching electron-builder appId & WinShell::SetLnkAUMI
  WriteRegStr HKCU "Software\Classes\AppUserModelId\${IBFORGE_AUMID}" "DisplayName" "IBForge Studio"
  WriteRegStr HKCU "Software\Classes\AppUserModelId\${IBFORGE_AUMID}" "IconUri" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ; Clean legacy mismatched AppUserModelID from older versions
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\${IBFORGE_LEGACY_AUMID}"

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
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\${IBFORGE_LEGACY_AUMID}"
  DeleteRegKey HKCU "Software\Classes\IBForgeStudio.SQL"
  DeleteRegKey HKCU "Software\Classes\IBForgeStudio.FDB"
  DeleteRegValue HKCU "Software\Classes\.sql\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.ddl\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.psql\OpenWithProgids" "IBForgeStudio.SQL"
  DeleteRegValue HKCU "Software\Classes\.fdb\OpenWithProgids" "IBForgeStudio.FDB"
  DeleteRegValue HKCU "Software\Classes\.gdb\OpenWithProgids" "IBForgeStudio.FDB"
!macroend
