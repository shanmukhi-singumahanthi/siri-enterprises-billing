@echo off
title Stop SIRI ENTERPRISES Billing Server
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-siri.ps1"
echo.
pause
