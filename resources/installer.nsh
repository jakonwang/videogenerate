; 软件名从 Klipmill 改成 KLIPMILL：只差大小写，NSIS 认为是同一个名字，更新时会留着旧快捷方式。
; 先改成临时名再改回来，图标下面的名字才会变成大写。
!macro fixShortcutCase LINK
  ${if} ${FileExists} "${LINK}"
    Rename "${LINK}" "${LINK}.tmp"
    Rename "${LINK}.tmp" "${LINK}"
    ClearErrors
  ${endIf}
!macroend

!macro customInstall
  !insertmacro fixShortcutCase "$newDesktopLink"
  !insertmacro fixShortcutCase "$newStartMenuLink"
!macroend
