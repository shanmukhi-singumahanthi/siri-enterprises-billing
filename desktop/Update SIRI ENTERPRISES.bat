@echo off
title SIRI ENTERPRISES - Safe Update
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-siri.ps1"
echo.
pause
