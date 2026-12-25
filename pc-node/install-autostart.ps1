param(
  [string]$TaskName = "LuminaPCNode",
  [string]$StartScript = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $StartScript) { $StartScript = Join-Path $ScriptDir "start-pc-node.ps1" }

if (-not (Test-Path $StartScript)) {
  Write-Error "Cannot find start script: $StartScript"
  exit 1
}

# Require Administrator so the task can run as NT AUTHORITY\SYSTEM BEFORE Windows login!
$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $IsAdmin) {
  Write-Host "[ELEVATE] Administrator permission required for pre-login SYSTEM boot startup..." -ForegroundColor Yellow
  Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -TaskName `"$TaskName`" -StartScript `"$StartScript`""
  exit 0
}

# Remove any old logon-only task cleanly
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null

$Action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartScript`"" `
  -WorkingDirectory $ScriptDir

# True AtStartup trigger (starts BEFORE user login / password screen!) with 15s delay for network
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Trigger.Delay = "PT15S"

$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Days 3650)

# Run as SYSTEM so it boots automatically even if nobody logs in after a power cut!
$Principal = New-ScheduledTaskPrincipal `
  -UserId "SYSTEM" `
  -LogonType ServiceAccount `
  -RunLevel Highest

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Principal $Principal `
  -Force | Out-Null

Write-Host ""
Write-Host "[OK] Pre-Login SYSTEM Auto-Start task '$TaskName' registered!" -ForegroundColor Green
Write-Host "     Runs BEFORE Windows login on EVERY boot / power recovery (even after days offline!)." -ForegroundColor Gray
Write-Host "     Start right now:  Start-ScheduledTask -TaskName '$TaskName'" -ForegroundColor Cyan
Write-Host "     Check status:     Get-ScheduledTask -TaskName '$TaskName' | Select-Object TaskName,State" -ForegroundColor Cyan
Write-Host "     Remove later:     Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false" -ForegroundColor Gray
Write-Host ""
Pause
