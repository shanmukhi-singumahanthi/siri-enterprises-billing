@echo off
title SIRI ENTERPRISES - Server Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0status-siri.ps1"
pause
