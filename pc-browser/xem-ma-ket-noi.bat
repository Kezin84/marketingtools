@echo off
chcp 65001 >nul
title SUPER SONAI - Xem Ma Ket Noi Tram PC
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$cfgPath = Join-Path (Get-Location).Path 'data\config.json'; " ^
  "$port = 3849; $token = '(chua tao - hay chay Tram PC 1 lan)'; " ^
  "if (Test-Path $cfgPath) { " ^
  "  $c = Get-Content $cfgPath -Raw | ConvertFrom-Json; " ^
  "  if ($c.port) { $port = $c.port }; " ^
  "  if ($c.token) { $token = $c.token; try { Set-Clipboard -Value $token } catch {} } " ^
  "}; " ^
  "$alive = $false; " ^
  "try { $null = Invoke-RestMethod \"http://127.0.0.1:$port/api/ping\" -TimeoutSec 2; $alive = $true } catch {}; " ^
  "$tsUrl = ''; " ^
  "if (Get-Command tailscale -ErrorAction SilentlyContinue) { " ^
  "  try { " ^
  "    $st = tailscale status --json | ConvertFrom-Json; " ^
  "    $dns = ($st.Self.DNSName).TrimEnd('.'); " ^
  "    if ($dns) { $tsUrl = \"https://${dns}:8443\" } " ^
  "  } catch {} " ^
  "}; " ^
  "Write-Host '=============================================================='; " ^
  "Write-Host '  THONG TIN KET NOI TRAM TRINH DUYET AO PC (SUPER SONAI)'; " ^
  "Write-Host '=============================================================='; " ^
  "Write-Host ('  Trang thai        : ' + $(if ($alive) { 'DANG CHAY (san sang)' } else { 'DANG TAT' })); " ^
  "Write-Host \"  Dia chi May tinh  : http://127.0.0.1:$port\"; " ^
  "if ($tsUrl) { Write-Host \"  Dia chi Dien thoai: $tsUrl  (qua Tailscale)\" }; " ^
  "Write-Host \"  Ma ket noi (Token): $token\"; " ^
  "if ($token -notlike '(*') { Write-Host '  (Da tu copy Ma ket noi vao Clipboard - bam Ctrl+V de dan!)' }; " ^
  "Write-Host '=============================================================='"

if not "%~1"=="--nopause" pause
