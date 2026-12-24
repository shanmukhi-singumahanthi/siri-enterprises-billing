param(
  [int]$Port = 4005
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:SIRI_OFFLINE_DATA_DIR) { $env:SIRI_OFFLINE_DATA_DIR } else { Join-Path $ProjectRoot 'data' }
$LockPath = Join-Path $DataDir 'siri-desktop.lock'

Write-Host ""
Write-Host "SIRI ENTERPRISES - Graceful Server Shutdown" -ForegroundColor Cyan

if (-not (Test-Path $LockPath)) {
  Write-Host "SIRI ENTERPRISES desktop server is not currently running (no lockfile found)." -ForegroundColor Yellow
  exit 0
}

$lock = Get-Content $LockPath -Raw | ConvertFrom-Json
$targetHost = if ($lock.host) { $lock.host } else { '127.0.0.1' }
$targetPort = if ($lock.port) { $lock.port } else { $Port }
$shutdownUrl = "http://${targetHost}:${targetPort}/api/desktop/shutdown"

try {
  $headers = @{ 'X-Siri-Shutdown-Token' = $lock.shutdownToken }
  $resp = Invoke-RestMethod -Uri $shutdownUrl -Method Post -Headers $headers -TimeoutSec 5
  Write-Host "Shutdown signal accepted (PID $($lock.pid)). Flushing SQLite WAL cleanly..." -ForegroundColor Green
} catch {
  Write-Host "Server did not respond over HTTP; checking PID $($lock.pid)..." -ForegroundColor Yellow
  try {
    $proc = Get-Process -Id $lock.pid -ErrorAction SilentlyContinue
    if ($proc) {
      Stop-Process -Id $lock.pid -ErrorAction SilentlyContinue
    }
  } catch {
    # ignore
  }
}

# Wait up to 8 seconds for lockfile removal & clean process exit
for ($i = 0; $i -lt 16; $i++) {
  Start-Sleep -Milliseconds 500
  $alive = Get-Process -Id $lock.pid -ErrorAction SilentlyContinue
  if (-not $alive -and -not (Test-Path $LockPath)) {
    Write-Host "SIRI ENTERPRISES stopped cleanly. All local data safely flushed." -ForegroundColor Green
    exit 0
  }
}

if (Test-Path $LockPath) {
  $alive = Get-Process -Id $lock.pid -ErrorAction SilentlyContinue
  if (-not $alive) {
    Remove-Item $LockPath -Force -ErrorAction SilentlyContinue
    Write-Host "SIRI ENTERPRISES stopped and stale lockfile cleaned." -ForegroundColor Green
    exit 0
  }
}

Write-Host "WARNING: Process $($lock.pid) is still shutting down. Please check status again in a few seconds." -ForegroundColor Yellow
exit 1
