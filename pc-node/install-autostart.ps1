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

$Action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartScript`"" `
  -WorkingDirectory $ScriptDir

$Trigger = New-ScheduledTaskTrigger -AtStartup
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Days 3650)

$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Principal $Principal `
  -Force | Out-Null

Write-Host "[OK] Auto-start task '$TaskName' registered!" -ForegroundColor Green
Write-Host "     It will automatically start after every reboot / power recovery." -ForegroundColor Gray
Write-Host "     To test immediately: Start-ScheduledTask -TaskName '$TaskName'" -ForegroundColor Cyan
Write-Host "     To remove later:     Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false" -ForegroundColor Gray
