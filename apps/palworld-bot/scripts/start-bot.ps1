$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

if (-not (Test-Path (Join-Path $ProjectRoot '.env'))) {
  Write-Error 'Arquivo .env não encontrado. Copie .env.example para .env e preencha suas credenciais.'
  exit 1
}

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
$NodeExe = if ($NodeCmd) { $NodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
if (-not (Test-Path $NodeExe)) {
  Write-Error "Executável node.exe não encontrado ($NodeExe)."
  exit 1
}

$DistEntry = Join-Path $ProjectRoot 'dist\index.js'
if (-not (Test-Path $DistEntry)) {
  Write-Host '[palworld-bot] dist\index.js não encontrado. Compilando TypeScript...'
  & pnpm --filter @homelab-bots/palworld-bot... build
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}

$LogsDir = Join-Path $ProjectRoot 'logs'
if (-not (Test-Path $LogsDir)) {
  New-Item -ItemType Directory -Path $LogsDir | Out-Null
}

$LogFile = Join-Path $LogsDir 'bot.log'
$ErrLogFile = Join-Path $LogsDir 'bot.err.log'
$PidFile = Join-Path $LogsDir 'bot.pid'

foreach ($file in @($LogFile, $ErrLogFile)) {
  if ((Test-Path $file) -and ((Get-Item $file).Length -gt 5MB)) {
    Move-Item -Path $file -Destination "$file.old" -Force
  }
}

if (Test-Path $PidFile) {
  $rawPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  $existingPid = 0
  if ([int]::TryParse($rawPid, [ref]$existingPid)) {
    $existingProc = Get-Process -Id $existingPid -ErrorAction SilentlyContinue
    if ($existingProc -and $existingProc.ProcessName -eq 'node') {
      "[$(Get-Date -Format 's')] [start-bot] Instância já ativa (PID $existingPid). Abortando duplicata." | Add-Content $LogFile
      exit 0
    }
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

$runningManual = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object {
    $_.CommandLine -and (
      $_.CommandLine -like "*$DistEntry*" -or
      $_.CommandLine -like '*dist/index.js*' -or
      $_.CommandLine -like '*dist\index.js*'
    )
  } |
  Select-Object -First 1

if ($runningManual) {
  "[$(Get-Date -Format 's')] [start-bot] Processo manual já em execução (PID $($runningManual.ProcessId)). Abortando duplicata." | Add-Content $LogFile
  exit 0
}

"[$(Get-Date -Format 's')] [start-bot] Iniciando palworld-bot..." | Add-Content $LogFile

$proc = Start-Process `
  -FilePath $NodeExe `
  -ArgumentList "`"$DistEntry`"" `
  -WorkingDirectory $ProjectRoot `
  -WindowStyle Hidden `
  -RedirectStandardOutput $LogFile `
  -RedirectStandardError $ErrLogFile `
  -PassThru

Set-Content -Path $PidFile -Value $proc.Id -Encoding Ascii

try {
  $proc.WaitForExit()
  $exitCode = $proc.ExitCode
  "[$(Get-Date -Format 's')] [start-bot] Processo encerrado com código $exitCode." | Add-Content $LogFile
  exit $exitCode
} finally {
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
