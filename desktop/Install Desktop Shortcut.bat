@echo off
title SIRI ENTERPRISES - Install Desktop Shortcut
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-shortcuts.ps1" -IncludeUtilityShortcuts
echo.
echo Desktop shortcuts created. To also enable Windows Auto-Start at login, run:
echo   powershell -ExecutionPolicy Bypass -File "%~dp0install-shortcuts.ps1" -EnableAutoStart
echo.
pause
