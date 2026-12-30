@echo off
chcp 65001 >nul
title SUPER SONAI - Tram Trinh Duyet Ao PC
cd /d "%~dp0"

echo.
echo ==============================================================
echo   Dang khoi dong Tram Trinh Duyet Ao PC (SUPER SONAI)...
echo ==============================================================
echo.

if not exist "node_modules" (
  echo [1/2] Lan dau chay: dang cai cac goi can thiet...
  call yarn install
  if errorlevel 1 (
    echo Loi cai dat goi. Hay kiem tra da cai Node.js va Yarn chua.
    pause
    exit /b 1
  )
)

call yarn start
if errorlevel 1 (
  echo.
  echo Tram trinh duyet da dung do gap loi.
  pause
)
