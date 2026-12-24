param(
  [switch]$SkipPull,
  [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$StopPs1 = Join-Path $PSScriptRoot 'stop-siri.ps1'
$StartPs1 = Join-Path $PSScriptRoot 'start-siri.ps1'
$TsxBin = Join-Path $ProjectRoot 'node_modules\.bin\tsx.cmd'

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  SIRI ENTERPRISES - Safe Desktop Update Procedure   " -ForegroundColor White
Write-Host "=====================================================" -ForegroundColor Cyan

Push-Location $ProjectRoot
try {
  # Step 1: Stop local desktop server gracefully so SQLite WAL is cleanly flushed
  Write-Host "[1/6] Stopping running SIRI server gracefully..." -ForegroundColor Cyan
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StopPs1

  # Step 2: Take mandatory SHA-256 verified pre-update backup BEFORE touching code
  Write-Host "[2/6] Creating mandatory verified pre-update SQLite backup..." -ForegroundColor Cyan
  & $TsxBin server/offline/cli.ts backup --label=pre-update
  if ($LASTEXITCODE -ne 0) {
    throw "Pre-update backup failed. Aborting update to protect business data."
  }

  # Step 3: Refuse to overwrite uncommitted local changes
  $dirty = & git status --porcelain
  if ($dirty) {
    throw "Working directory has uncommitted local changes. Commit or stash them before updating."
  }

  # Step 4: Fast-forward pull from verified GitHub main (never touches .env or data/)
  if (-not $SkipPull) {
    Write-Host "[3/6] Pulling verified updates from GitHub..." -ForegroundColor Cyan
    $prevPkgHash = (Get-FileHash package-lock.json -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash
    & git pull --ff-only origin main
    if ($LASTEXITCODE -ne 0) {
      throw "Git fast-forward pull failed. Local database and backup remain untouched."
    }
    $newPkgHash = (Get-FileHash package-lock.json -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash
    if ($prevPkgHash -ne $newPkgHash) {
      Write-Host "[4/6] package-lock.json changed; updating dependencies..." -ForegroundColor Cyan
      & npm.cmd ci
      if ($LASTEXITCODE -ne 0) { throw "npm ci failed." }
    } else {
      Write-Host "[4/6] Dependencies unchanged; skipping npm ci." -ForegroundColor DarkGray
    }
  } else {
    Write-Host "[3-4/6] SkipPull enabled; verifying local build only." -ForegroundColor DarkGray
  }

  # Step 5: Rebuild TypeScript & offline React frontend bundle
  Write-Host "[5/6] Rebuilding offline frontend & verifying TypeScript..." -ForegroundColor Cyan
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) {
    throw "Build failed. Previous backup is safely stored in data/backups/."
  }

  # Step 6: Verify SQLite DB integrity & record counts
  Write-Host "[6/6] Verifying local SQLite database integrity..." -ForegroundColor Cyan
  & $TsxBin server/offline/cli.ts verify-import
  if ($LASTEXITCODE -ne 0) {
    throw "Post-update SQLite integrity check failed!"
  }

  Write-Host ""
  Write-Host "UPDATE COMPLETED SAFELY. Your .env and data/siri-offline.db were preserved." -ForegroundColor Green

  if (-not $NoRestart) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $StartPs1
  }
} finally {
  Pop-Location
}
