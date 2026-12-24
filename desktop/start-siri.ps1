param(
  [switch]$Offline,
  [switch]$NoBrowser,
  [int]$Port = 4005
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DataDir = if ($env:SIRI_OFFLINE_DATA_DIR) { $env:SIRI_OFFLINE_DATA_DIR } else { Join-Path $ProjectRoot 'data' }
$LockPath = Join-Path $DataDir 'siri-desktop.lock'
$LogPath = Join-Path $DataDir 'desktop-server.log'
$ErrLogPath = Join-Path $DataDir 'desktop-server.err.log'
$DistIndex = Join-Path $ProjectRoot 'dist\index.html'
$BaseUrl = "http://127.0.0.1:$Port"

function Open-SiriWindow {
  param([string]$Url)
  $browsers = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  )
  foreach ($b in $browsers) {
    if ($b -and (Test-Path $b)) {
      Start-Process -FilePath $b -ArgumentList "--app=$Url"
      return
    }
  }
  Start-Process $Url
}

function Get-RunningStatus {
  param([string]$Url)
  try {
    return Invoke-RestMethod -Uri "$Url/api/desktop/status" -Method Get -TimeoutSec 2
  } catch {
    return $null
  }
}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  SIRI ENTERPRISES - Ortho Tools Billing & Inventory " -ForegroundColor White
Write-Host "=====================================================" -ForegroundColor Cyan

# 1. Check if already running (single-instance protection)
$existingStatus = Get-RunningStatus -Url $BaseUrl
if ($existingStatus -and $existingStatus.running) {
  Write-Host "  Status : ALREADY RUNNING (PID $($existingStatus.pid))" -ForegroundColor Green
  Write-Host "  URL    : $($existingStatus.url)" -ForegroundColor White
  Write-Host "  Mode   : $($existingStatus.activeMode)" -ForegroundColor Yellow
  Write-Host "  Pending: $($existingStatus.pendingSyncCount) sync item(s)" -ForegroundColor White
  Write-Host ""
  if (-not $NoBrowser) {
    Write-Host "Opening existing SIRI ENTERPRISES window..." -ForegroundColor Cyan
    Open-SiriWindow -Url $existingStatus.url
  }
  exit 0
}

# 2. Ensure offline frontend bundle exists (only runs build if dist/index.html is missing)
if (-not (Test-Path $DistIndex)) {
  Write-Host "Building frontend bundle for offline use (one-time)..." -ForegroundColor Yellow
  Push-Location $ProjectRoot
  try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) {
      throw "Frontend build failed. Please check Node.js and npm installation."
    }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path $DataDir)) {
  New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

# 3. Start local desktop server in background (works 100% without internet)
$TsxBin = Join-Path $ProjectRoot 'node_modules\.bin\tsx.cmd'
if (-not (Test-Path $TsxBin)) {
  throw "Local runtime dependency missing ($TsxBin). Run 'npm install' once while connected to internet."
}

$argList = @('server/desktop.ts', "--port=$Port")
if ($Offline) {
  $argList += '--offline'
}

Write-Host "Starting local SIRI ENTERPRISES server..." -ForegroundColor Cyan
Start-Process -FilePath $TsxBin `
  -ArgumentList $argList `
  -WorkingDirectory $ProjectRoot `
  -WindowStyle Hidden `
  -RedirectStandardOutput $LogPath `
  -RedirectStandardError $ErrLogPath | Out-Null

# 4. Wait up to 25 seconds for local server to become ready
$status = $null
for ($i = 0; $i -lt 50; $i++) {
  Start-Sleep -Milliseconds 500
  $status = Get-RunningStatus -Url $BaseUrl
  if ($status -and $status.running) { break }
}

if (-not ($status -and $status.running)) {
  Write-Host "ERROR: SIRI ENTERPRISES server did not start within 25 seconds." -ForegroundColor Red
  if (Test-Path $ErrLogPath) {
    Write-Host "--- Recent Error Log ---" -ForegroundColor Yellow
    Get-Content $ErrLogPath -Tail 20
  }
  exit 1
}

Write-Host "  Status   : RUNNING (PID $($status.pid))" -ForegroundColor Green
Write-Host "  URL      : $($status.url)" -ForegroundColor White
Write-Host "  Mode     : $($status.activeMode) (Preference: $($status.modePreference))" -ForegroundColor Yellow
Write-Host "  Database : $($status.database.path) ($($status.database.productCount) products)" -ForegroundColor White
Write-Host "  Sync     : $($status.syncStatus) ($($status.pendingSyncCount) pending)" -ForegroundColor White
Write-Host ""

if (-not $NoBrowser) {
  Write-Host "Launching SIRI ENTERPRISES application window..." -ForegroundColor Cyan
  Open-SiriWindow -Url $status.url
}
exit 0
