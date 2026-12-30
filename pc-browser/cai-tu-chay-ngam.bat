@echo off
chcp 65001 >nul
title SUPER SONAI - Cai Tu Chay Ngam Trinh Duyet Ao PC
cd /d "%~dp0"

echo.
echo ==============================================================
echo   CAI DAT TU CHAY NGAM KHI MO WINDOWS (KHONG HIEN CUA SO DEN)
echo ==============================================================
echo.

if not exist "node_modules" (
  echo Dang cai goi can thiet lan dau...
  call yarn install
  if errorlevel 1 (
    echo Loi cai dat goi!
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Get-Location).Path; " ^
  "$startup = [Environment]::GetFolderPath('Startup'); " ^
  "$lnkPath = Join-Path $startup 'SUPER SONAI - Trinh duyet ao PC.lnk'; " ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$sc = $ws.CreateShortcut($lnkPath); " ^
  "$sc.TargetPath = 'wscript.exe'; " ^
  "$sc.Arguments = '\"' + (Join-Path $root 'chay-ngam.vbs') + '\"'; " ^
  "$sc.WorkingDirectory = $root; " ^
  "$sc.Description = 'Tu chay ngam Tram Trinh Duyet Ao PC cho SUPER SONAI'; " ^
  "$sc.Save(); " ^
  "Write-Host '[OK] Da gan tu khoi dong ngam khi mo Windows.'; " ^
  "& (Join-Path $root 'scripts\start-bg.ps1') -Restart; " ^
  "Start-Sleep -Seconds 2; " ^
  "try { " ^
  "  $ping = Invoke-RestMethod 'http://127.0.0.1:3849/api/ping' -TimeoutSec 4; " ^
  "  Write-Host '[OK] Tram Trinh Duyet Ao dang chay ngam muot ma!' -ForegroundColor Green; " ^
  "} catch { " ^
  "  Write-Host '[!] Chua thay phan hoi tren cong 3849, hay xem file data\service-err.log' -ForegroundColor Yellow; " ^
  "}"

echo.
call "%~dp0xem-ma-ket-noi.bat" --nopause
echo.
echo Tu gio cu bat may tinh la web SUPER SONAI tu ket noi ngay!
pause
