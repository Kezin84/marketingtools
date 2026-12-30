@echo off
chcp 65001 >nul
title SUPER SONAI - Tat Tu Chay Ngam Trinh Duyet Ao PC
cd /d "%~dp0"

echo.
echo Dang tat Tram Trinh Duyet Ao va go khoi khoi dong Windows...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$startup = [Environment]::GetFolderPath('Startup'); " ^
  "$lnkPath = Join-Path $startup 'SUPER SONAI - Trinh duyet ao PC.lnk'; " ^
  "if (Test-Path $lnkPath) { Remove-Item $lnkPath -Force; Write-Host '[OK] Da go khoi Startup Windows.' } else { Write-Host '[-] Khong co muc Startup nao.' }; " ^
  "$conns = Get-NetTCPConnection -LocalPort 3849 -State Listen -ErrorAction SilentlyContinue; " ^
  "if ($conns) { " ^
  "  foreach ($pid0 in ($conns | Select-Object -ExpandProperty OwningProcess -Unique)) { " ^
  "    if ($pid0 -gt 0) { Stop-Process -Id $pid0 -Force -ErrorAction SilentlyContinue } " ^
  "  } " ^
  "  Write-Host '[OK] Da tat Tram Trinh Duyet Ao dang chay ngam.' " ^
  "} else { Write-Host '[-] Tram Trinh Duyet Ao hien dang tat.' }"

echo.
pause
