Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "D:\Code PAR"
WshShell.Run "node start_online.js", 0, False
