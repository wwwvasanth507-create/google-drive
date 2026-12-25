param(
  [int]$Port = 8788,
  [string]$DataDir = ".\lumina-data",
  [string]$PcKey = $env:PC_NODE_KEY,
  [string]$TunnelToken = $env:CLOUDFLARED_TOKEN
)

$ErrorActionPreference = "Continue"
$env:PORT = "$Port"
$env:LUMINA_DATA_DIR = $DataDir
if ($PcKey) { $env:PC_NODE_KEY = $PcKey }

Write-Host "Starting LUMINA Home PC Metadata Node (power-cut safe SQLite WAL)..." -ForegroundColor Cyan
Write-Host "Data Dir: $DataDir | Port: $Port" -ForegroundColor Gray

# Optional: start free Cloudflare Tunnel if cloudflared is installed and token provided
if ($TunnelToken -and (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath "cloudflared" -ArgumentList "tunnel", "run", "--token", $TunnelToken -WindowStyle Hidden
  Write-Host "Cloudflare Tunnel started in background." -ForegroundColor Green
}

# Initial sync from cloud mirror when power returns
if (Get-Command node -ErrorAction SilentlyContinue) {
  Write-Host "Running initial catch-up sync..." -ForegroundColor Yellow
  node sync.mjs
  while ($true) {
    node server.mjs
    Write-Host "PC Node exited. Restarting in 3 seconds..." -ForegroundColor Yellow
    Start-Sleep -Seconds 3
  }
} else {
  Write-Host "Node.js 22+ is required. Install from https://nodejs.org/" -ForegroundColor Red
}
