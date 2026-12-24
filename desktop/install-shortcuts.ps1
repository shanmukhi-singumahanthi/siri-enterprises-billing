param(
  [string]$TargetDir = [Environment]::GetFolderPath('Desktop'),
  [string]$StartupDir = [Environment]::GetFolderPath('Startup'),
  [switch]$EnableAutoStart,
  [switch]$DisableAutoStart,
  [switch]$IncludeUtilityShortcuts
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$StartBat = Join-Path $PSScriptRoot 'Start SIRI ENTERPRISES.bat'
$StopBat = Join-Path $PSScriptRoot 'Stop SIRI ENTERPRISES.bat'
$StatusBat = Join-Path $PSScriptRoot 'Check SIRI Status.bat'
$StartPs1 = Join-Path $PSScriptRoot 'start-siri.ps1'

if (-not (Test-Path $TargetDir)) {
  New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

$wsh = New-Object -ComObject WScript.Shell

function New-ShortcutFile {
  param(
    [string]$ShortcutPath,
    [string]$TargetPath,
    [string]$Arguments,
    [string]$WorkingDirectory,
    [string]$Description,
    [int]$WindowStyle = 7
  )
  $sc = $wsh.CreateShortcut($ShortcutPath)
  $sc.TargetPath = $TargetPath
  if ($Arguments) { $sc.Arguments = $Arguments }
  $sc.WorkingDirectory = $WorkingDirectory
  $sc.Description = $Description
  $sc.WindowStyle = $WindowStyle
  $sc.IconLocation = "$env:SystemRoot\System32\shell32.dll,43"
  $sc.Save()
}

# 1. Primary One-Click Desktop Shortcut
$mainShortcut = Join-Path $TargetDir 'SIRI ENTERPRISES Billing.lnk'
New-ShortcutFile `
  -ShortcutPath $mainShortcut `
  -TargetPath 'powershell.exe' `
  -Arguments "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$StartPs1`"" `
  -WorkingDirectory $ProjectRoot `
  -Description 'Launch SIRI ENTERPRISES Ortho Tools Billing & Inventory (Online + Offline)' `
  -WindowStyle 7

Write-Host "Created Desktop shortcut: $mainShortcut" -ForegroundColor Green

if ($IncludeUtilityShortcuts) {
  $stopShortcut = Join-Path $TargetDir 'Stop SIRI Billing.lnk'
  New-ShortcutFile `
    -ShortcutPath $stopShortcut `
    -TargetPath $StopBat `
    -Arguments '' `
    -WorkingDirectory $ProjectRoot `
    -Description 'Gracefully stop SIRI ENTERPRISES local server and flush SQLite WAL' `
    -WindowStyle 1

  $statusShortcut = Join-Path $TargetDir 'SIRI Billing Status.lnk'
  New-ShortcutFile `
    -ShortcutPath $statusShortcut `
    -TargetPath $StatusBat `
    -Arguments '' `
    -WorkingDirectory $ProjectRoot `
    -Description 'Check SIRI ENTERPRISES local server, sync, and backup status' `
    -WindowStyle 1

  Write-Host "Created utility shortcuts: $stopShortcut, $statusShortcut" -ForegroundColor Green
}

# 2. Optional Windows Auto-Start at Login (starts local server silently in background)
$autoStartShortcut = Join-Path $StartupDir 'SIRI ENTERPRISES Billing.lnk'
if ($EnableAutoStart) {
  if (-not (Test-Path $StartupDir)) {
    New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null
  }
  New-ShortcutFile `
    -ShortcutPath $autoStartShortcut `
    -TargetPath 'powershell.exe' `
    -Arguments "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$StartPs1`" -NoBrowser" `
    -WorkingDirectory $ProjectRoot `
    -Description 'Auto-start SIRI ENTERPRISES local billing server on Windows login' `
    -WindowStyle 7
  Write-Host "Enabled Windows Auto-Start: $autoStartShortcut" -ForegroundColor Green
} elseif ($DisableAutoStart) {
  if (Test-Path $autoStartShortcut) {
    Remove-Item $autoStartShortcut -Force
    Write-Host "Disabled Windows Auto-Start (removed $autoStartShortcut)" -ForegroundColor Yellow
  } else {
    Write-Host "Windows Auto-Start was not enabled." -ForegroundColor Yellow
  }
}

exit 0
