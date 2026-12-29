@echo off
setlocal EnableExtensions
chcp 65001 >nul
title GAS RDP - 0. Buka Windows Firewall Port 4000 (Inbound TCP)

echo ============================================================================
echo   OPHELIA GAS - BUKA FIREWALL PORT 4000 TCP INBOUND DI RDP
echo   Diperlukan agar proxy Vercel dapat mengakses GAS API di port 4000.
echo ============================================================================
echo.

net session >nul 2>&1
if errorlevel 1 (
  echo [PERLU ADMIN] Klik kanan file ini -^> "Run as administrator"!
  echo.
  pause
  exit /b 1
)

echo [1/2] Menghapus rule lama jika ada...
netsh advfirewall firewall delete rule name="Ophelia GAS API Port 4000" >nul 2>&1

echo [2/2] Menambahkan rule Inbound TCP Port 4000...
netsh advfirewall firewall add rule name="Ophelia GAS API Port 4000" dir=in action=allow protocol=TCP localport=4000
if errorlevel 1 (
  echo [ERROR] Gagal menambahkan rule Windows Firewall.
  pause
  exit /b 1
)

echo.
echo [OK] Port 4000 TCP Inbound sudah terbuka di Windows Firewall!
echo      Vercel sekarang dapat meneruskan request ke http://IP_PUBLIC_RDP_ANDA:4000/api/v1
echo.
pause
exit /b 0
