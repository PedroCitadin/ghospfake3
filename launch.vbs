Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "cmd /c node server.js", 1
Set WshShell = Nothing
