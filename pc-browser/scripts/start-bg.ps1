param(
  [switch]$Restart
)

$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $root 'data'
if (!(Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir -Force | Out-Null }

$port = 3849
$cfgPath = Join-Path $dataDir 'config.json'
if (Test-Path $cfgPath) {
  try {
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    if ($cfg.port) { $port = [int]$cfg.port }
  } catch {}
}

$existing = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($existing) {
  if ($Restart) {
    $pids = $existing | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($procId in $pids) {
      if ($procId -gt 0) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
    }
    Start-Sleep -Milliseconds 800
  } else {
    exit 0
  }
}

$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) { exit 1 }

$tsxCli = Join-Path $root 'node_modules\tsx\dist\cli.mjs'
$entry = Join-Path $root 'src\index.ts'
$logOut = Join-Path $dataDir 'service.log'
$logErr = Join-Path $dataDir 'service-err.log'

Start-Process -FilePath $nodeExe `
  -ArgumentList @("`"$tsxCli`"", "`"$entry`"") `
  -WorkingDirectory $root `
  -WindowStyle Hidden `
  -RedirectStandardOutput $logOut `
  -RedirectStandardError $logErr
