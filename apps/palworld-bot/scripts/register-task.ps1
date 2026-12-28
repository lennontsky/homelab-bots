$ErrorActionPreference = 'Stop'

$TaskName = 'Palworld Discord Bot'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VbsPath = Join-Path $PSScriptRoot 'launch-hidden.vbs'
$UserAccount = "$env:USERDOMAIN\$env:USERNAME"

if (-not (Test-Path $VbsPath)) {
  Write-Error "Script não encontrado: $VbsPath"
  exit 1
}

$action = New-ScheduledTaskAction `
  -Execute 'wscript.exe' `
  -Argument "`"$VbsPath`"" `
  -WorkingDirectory $ProjectRoot

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $UserAccount

$principal = New-ScheduledTaskPrincipal `
  -UserId $UserAccount `
  -LogonType Interactive `
  -RunLevel Limited

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -DontStopOnIdleEnd `
  -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description 'Inicia o palworld-bot em background ao fazer logon no Windows' `
  -Force | Out-Null

Write-Host "[palworld-bot] Tarefa '$TaskName' registrada com sucesso para $UserAccount."
Write-Host "[palworld-bot] Comandos úteis:"
Write-Host "  Iniciar agora : Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "  Parar         : Stop-ScheduledTask -TaskName '$TaskName'"
Write-Host "  Status        : Get-ScheduledTask -TaskName '$TaskName'"
