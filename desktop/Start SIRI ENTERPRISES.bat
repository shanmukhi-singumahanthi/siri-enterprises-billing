@echo off
title SIRI ENTERPRISES - Ortho Tools Billing & Inventory
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-siri.ps1" %*
if errorlevel 1 (
  echo.
  echo Press any key to close...
  pause >nul
)
