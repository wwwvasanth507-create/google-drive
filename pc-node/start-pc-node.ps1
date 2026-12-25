param(
  [int]$Port = 8788,
  [int]$MaxDbGb = 150,
  [string]$DataDir = "",
  [string]$PcKey = $env:PC_NODE_KEY,
  [string]$TunnelToken = $env:CLOUDFLARED_TOKEN,
  [string]$R2SyncUrl = $env:R2_SYNC_URL,
  [string]$AdminSyncKey = $env:ADMIN_SYNC_KEY
)

$ErrorActionPreference = "Continue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

if (-not $DataDir) { $DataDir = Join-Path $ScriptDir "lumina-data" }
$env:PORT = "$Port"
$env:MAX_DB_GB = "$MaxDbGb"
$env:LUMINA_DATA_DIR = $DataDir
if ($PcKey) { $env:PC_NODE_KEY = $PcKey }
if ($R2SyncUrl) { $env:R2_SYNC_URL = $R2SyncUrl }
if ($AdminSyncKey) { $env:ADMIN_SYNC_KEY = $AdminSyncKey }

# Load optional local .env file (never committed to git!)
$EnvFile = Join-Path $ScriptDir ".env"
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim('"').Trim("'")
      Set-Item -Path "env:$k" -Value $v
    }
  }
}

Write-Host "=== LUMINA Home PC Metadata Node ===" -ForegroundColor Cyan
Write-Host "Data Dir: $DataDir | Port: $Port | Hard Storage Lock: ${MaxDbGb} GB" -ForegroundColor Gray

# Optional free Cloudflare Tunnel auto-start
if ($env:CLOUDFLARED_TOKEN -and (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath "cloudflared" -ArgumentList "tunnel", "run", "--token", $env:CLOUDFLARED_TOKEN -WindowStyle Hidden
  Write-Host "[OK] Cloudflare Tunnel started in background." -ForegroundColor Green
}

# Optional Home PC Telegram Stream Bridge (requires SEPARATE 2nd TG_PC_SESSION!)
if ($env:TG_PC_SESSION -and $env:TG_API_ID -and $env:TG_API_HASH) {
  $TgDir = Join-Path (Split-Path -Parent $ScriptDir) "tg-stream-server"
  if (Test-Path (Join-Path $TgDir "server.mjs")) {
    $TgCmd = "set PORT=8790 && set TG_API_ID=$($env:TG_API_ID) && set TG_API_HASH=$($env:TG_API_HASH) && set TG_SESSION=$($env:TG_PC_SESSION) && set BRIDGE_KEY=$($env:TG_BRIDGE_PC_KEY) && node server.mjs"
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $TgCmd -WorkingDirectory $TgDir -WindowStyle Hidden
    Write-Host "[OK] Home PC Telegram Bridge started on :8790." -ForegroundColor Green
  }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js 22+ is required. Install from https://nodejs.org/" -ForegroundColor Red
  exit 1
}

# Periodic catch-up sync job (every 5 minutes)
Start-Job -ScriptBlock {
  param($dir)
  Set-Location $dir
  while ($true) {
    Start-Sleep -Seconds 300
    node sync.mjs
  }
} -ArgumentList $ScriptDir | Out-Null

Write-Host "[SYNC] Running initial catch-up sync after boot..." -ForegroundColor Yellow
node sync.mjs

# Keep server alive forever (auto-restart on crash / reboot recovery)
while ($true) {
  node server.mjs
  Write-Host "[WARN] PC Node exited. Restarting in 3 seconds..." -ForegroundColor Yellow
  Start-Sleep -Seconds 3
}
