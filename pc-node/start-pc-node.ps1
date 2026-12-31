param(
  [int]$Port = 8788,
  [int]$MaxDbGb = 150,
  [string]$DataDir = "",
  [string]$PcKey = $env:PC_NODE_KEY,
  [string]$TunnelToken = $env:CLOUDFLARED_TOKEN,
  [string]$R2SyncUrl = $env:R2_SYNC_URL,
  [string]$AdminSyncKey = $env:ADMIN_SYNC_KEY,
  [switch]$EnableTgBridge
)

$ErrorActionPreference = "Continue"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

# Refresh Machine PATH so node.exe and cloudflared.exe are always found under SYSTEM boot context
$MachinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
$env:Path = (@($MachinePath, $UserPath, "C:\Program Files\nodejs", "C:\Program Files (x86)\cloudflared", "C:\Program Files\cloudflared") | Where-Object { $_ }) -join ";"

if (-not $DataDir) { $DataDir = Join-Path $ScriptDir "lumina-data" }
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }
$LogFile = Join-Path $DataDir "boot.log"

function Write-BootLog([string]$Msg) {
  $Line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Msg"
  Add-Content -Path $LogFile -Value $Line -ErrorAction SilentlyContinue
  Write-Host $Line
}

# Load local .env file first (skip # comments, never committed to git!)
$EnvFile = Join-Path $ScriptDir ".env"
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith('#')) { return }
    if ($line -match '^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim('"').Trim("'")
      Set-Item -Path "env:$k" -Value $v
    }
  }
}

# Explicit CLI parameters override .env
$env:PORT = "$Port"
$env:MAX_DB_GB = "$MaxDbGb"
$env:LUMINA_DATA_DIR = $DataDir
if ($PcKey) { $env:PC_NODE_KEY = $PcKey }
if ($TunnelToken) { $env:CLOUDFLARED_TOKEN = $TunnelToken }
if ($R2SyncUrl) { $env:R2_SYNC_URL = $R2SyncUrl }
if ($AdminSyncKey) { $env:ADMIN_SYNC_KEY = $AdminSyncKey }
$env:PC_NODE_URL = "http://127.0.0.1:$Port"

$NodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $NodeExe) { $NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source }
$CfExe = (Get-Command cloudflared.exe -ErrorAction SilentlyContinue).Source
if (-not $CfExe) { $CfExe = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source }

Write-BootLog "=== LUMINA Home PC DB Node starting (mode=db-only, user=$env:USERNAME, port=$Port, lock=${MaxDbGb}GB) ==="

if (-not $NodeExe) {
  Write-BootLog "[ERROR] node.exe not found! Install Node.js 22+ from https://nodejs.org/"
  exit 1
}

# Stop any stale duplicate instances before starting fresh (safe after reboot/restart)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'server\.mjs' -and $_.CommandLine -match 'lumina-pc-server|pc-node|tg-stream-server' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'tunnel run' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# 1. Self-healing Cloudflare Tunnel watcher (auto-restarts on network drop / crash)
if ($env:CLOUDFLARED_TOKEN -and $CfExe) {
  $CfToken = $env:CLOUDFLARED_TOKEN
  Start-Job -ScriptBlock {
    param($exe, $token, $log)
    while ($true) {
      Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Starting cloudflared tunnel..." -ErrorAction SilentlyContinue
      & $exe tunnel run --token $token 2>&1 | Out-Null
      Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] cloudflared exited - restarting in 5s" -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 5
    }
  } -ArgumentList $CfExe, $CfToken, $LogFile | Out-Null
  Write-BootLog "[OK] Self-healing Cloudflare Tunnel watcher started."
}

# 2. Home PC Telegram Uploader Bridge (:8790) - local-only for HLS uploads to Telegram (NOT exposed to public streaming unless TG_BRIDGE_PC_URL is set on Worker vk!)
#    Pass -EnableTgBridge or set ENABLE_PC_TG_BRIDGE=1 in .env (with a UNIQUE TG_PC_SESSION!).
$RunPcTgBridge = $EnableTgBridge.IsPresent -or ($env:ENABLE_PC_TG_BRIDGE -eq "1")
if ($RunPcTgBridge -and $env:TG_PC_SESSION -and $env:TG_API_ID -and $env:TG_API_HASH) {
  $PcBridgeKey = if ($env:TG_BRIDGE_PC_KEY) { $env:TG_BRIDGE_PC_KEY } elseif ($env:TG_BRIDGE_KEY) { $env:TG_BRIDGE_KEY } else { $env:PC_NODE_KEY }
  $env:TG_BRIDGE_PC_KEY = $PcBridgeKey
  $TgDir = Join-Path (Split-Path -Parent $ScriptDir) "tg-stream-server"
  if (Test-Path (Join-Path $TgDir "server.mjs")) {
    Start-Job -ScriptBlock {
      param($node, $dir, $apiId, $apiHash, $session, $key, $log)
      Set-Location $dir
      $env:PORT = "8790"
      $env:TG_API_ID = $apiId
      $env:TG_API_HASH = $apiHash
      $env:TG_SESSION = $session
      $env:BRIDGE_KEY = $key
      while ($true) {
        Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Starting Home PC TG Uploader Bridge (:8790)..." -ErrorAction SilentlyContinue
        & $node server.mjs 2>&1 | Out-Null
        Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] TG Uploader Bridge exited - restarting in 5s" -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 5
      }
    } -ArgumentList $NodeExe, $TgDir, $env:TG_API_ID, $env:TG_API_HASH, $env:TG_PC_SESSION, $PcBridgeKey, $LogFile | Out-Null
    Write-BootLog "[OK] Home PC Telegram Uploader Bridge watcher started (:8790 - local upload only)."
  }
} else {
  Write-BootLog "[OK] Home PC running in DATABASE-ONLY mode (no Telegram bridge on PC)."
}

# 3. Resilient catch-up sync loop (checks every 60s, writes only when version changes! Retries every 20s if offline)
Start-Job -ScriptBlock {
  param($node, $dir, $log, $pcUrl)
  Set-Location $dir
  $env:PC_NODE_URL = $pcUrl
  Start-Sleep -Seconds 5
  while ($true) {
    $out = & $node sync.mjs 2>&1
    $ok = ($LASTEXITCODE -eq 0)
    if ($out -and -not (($out -join ' ') -match 'Up-to-date')) {
      Add-Content -Path $log -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] sync exit=$LASTEXITCODE :: $($out -join ' ')" -ErrorAction SilentlyContinue
    }
    if ($ok) { Start-Sleep -Seconds 60 } else { Start-Sleep -Seconds 20 }
  }
} -ArgumentList $NodeExe, $ScriptDir, $LogFile, $env:PC_NODE_URL | Out-Null

# 4. Keep PC Metadata Node alive forever (auto-restart on crash / reboot)
while ($true) {
  Write-BootLog "[RUN] Starting pc-node server.mjs on :$Port..."
  & $NodeExe (Join-Path $ScriptDir "server.mjs") 2>&1 | Out-Null
  Write-BootLog "[WARN] pc-node exited (code=$LASTEXITCODE) - restarting in 3s..."
  Start-Sleep -Seconds 3
}
