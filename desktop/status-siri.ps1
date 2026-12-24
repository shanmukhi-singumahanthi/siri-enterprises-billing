param(
  [int]$Port = 4005
)

$ErrorActionPreference = 'SilentlyContinue'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:SIRI_OFFLINE_DATA_DIR) { $env:SIRI_OFFLINE_DATA_DIR } else { Join-Path $ProjectRoot 'data' }
$LockPath = Join-Path $DataDir 'siri-desktop.lock'
$BackupDir = Join-Path $DataDir 'backups'
$DbPath = Join-Path $DataDir 'siri-offline.db'

if (Test-Path $LockPath) {
  try {
    $lock = Get-Content $LockPath -Raw | ConvertFrom-Json
    if ($lock.port) { $Port = [int]$lock.port }
  } catch {}
}

$BaseUrl = "http://127.0.0.1:$Port"
$status = $null
try {
  $status = Invoke-RestMethod -Uri "$BaseUrl/api/desktop/status" -Method Get -TimeoutSec 2
} catch {}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  SIRI ENTERPRISES - Desktop Server Status           " -ForegroundColor White
Write-Host "=====================================================" -ForegroundColor Cyan

if ($status -and $status.running) {
  Write-Host "  Server Status  : RUNNING" -ForegroundColor Green
  Write-Host "  Process ID     : $($status.pid)"
  Write-Host "  Uptime         : $($status.uptimeSeconds) seconds"
  Write-Host "  App URL        : $($status.url)"
  Write-Host "  Active Mode    : $($status.activeMode) (Preference: $($status.modePreference))" -ForegroundColor Yellow
  Write-Host "  Sync Status    : $($status.syncStatus)"
  Write-Host "  Pending Sync   : $($status.pendingSyncCount)"
  Write-Host "  Open Conflicts : $($status.openConflictCount)"
  Write-Host "  Frontend Built : $($status.frontendBuilt)"
  Write-Host "  SQLite Integrity: $($status.database.integrityOk) ($($status.database.journalMode))"
  Write-Host "  Products Cached: $($status.database.productCount)"
} else {
  Write-Host "  Server Status  : STOPPED" -ForegroundColor Yellow
  if (Test-Path $DbPath) {
    $sizeMb = [math]::Round((Get-Item $DbPath).Length / 1MB, 2)
    Write-Host "  Local Database : Present ($sizeMb MB) at $DbPath"
  } else {
    Write-Host "  Local Database : NOT INITIALIZED ($DbPath)" -ForegroundColor Red
  }
}

if (Test-Path $BackupDir) {
  $latest = Get-ChildItem -Path $BackupDir -Filter '*.db' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($latest) {
    $bMb = [math]::Round($latest.Length / 1MB, 2)
    Write-Host "  Latest Backup  : $($latest.Name) ($bMb MB, $($latest.LastWriteTime))"
  } else {
    Write-Host "  Latest Backup  : None yet"
  }
}
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host ""
