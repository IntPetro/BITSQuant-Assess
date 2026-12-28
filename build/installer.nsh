; Registers bitsquant:// during installation, so the website can open the app
; even before it has been started once.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\bitsquant" "" "URL:BITSQuant assessment link"
  WriteRegStr HKCU "Software\Classes\bitsquant" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\bitsquant\DefaultIcon" "" "$appExe,0"
  WriteRegStr HKCU "Software\Classes\bitsquant\shell\open\command" "" '"$appExe" "%1"'
!macroend
!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\bitsquant"
!macroend
