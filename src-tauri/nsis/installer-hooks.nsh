; Tauri v2 NSIS installer hooks.
;
; libmpv is bundled as a Tauri resource (installed under $INSTDIR\resources),
; but Windows resolves the DLL from the application directory at process
; start, before any code can change the search path. Copy it beside the
; executable after install and remove it on uninstall.

!macro NSIS_HOOK_POSTINSTALL
  CopyFiles /SILENT "$INSTDIR\resources\libmpv-2.dll" "$INSTDIR\libmpv-2.dll"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\libmpv-2.dll"
!macroend
