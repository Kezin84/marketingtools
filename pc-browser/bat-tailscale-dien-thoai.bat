@echo off
chcp 65001 >nul
title SUPER SONAI - Bat Dieu Khien Tu Xa Qua Tailscale
cd /d "%~dp0"

echo.
echo ==============================================================
echo   BAT DIEU KHIEN TRAM PC TU DIEN THOAI QUA TAILSCALE HTTPS
echo ==============================================================
echo.
echo Luu y: Neu day la lan dau, Tailscale se hien 1 duong link
echo        de anh bam xac nhan bat tinh nang Serve (1 lan duy nhat).
echo.

tailscale serve --bg --https=8443 http://127.0.0.1:3849
echo.
echo Trang thai Tailscale Serve hien tai:
tailscale serve status
echo.
call "%~dp0xem-ma-ket-noi.bat" --nopause
echo.
pause
