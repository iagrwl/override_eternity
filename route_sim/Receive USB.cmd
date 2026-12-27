@echo off
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0receive.ps1" %*
pause
