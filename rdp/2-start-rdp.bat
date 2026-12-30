@echo off
setlocal EnableExtensions
chcp 65001 >nul

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
call "%~dp0_use-node.bat"

if /i "%~1"=="--run-api" goto :run_api
if /i "%~1"=="--run-bot" goto :run_bot

title GAS RDP - 2. Start API dan Discord Bot
cd /d "%ROOT_DIR%"

echo ============================================================================
echo   OPHELIA GAS - START API ^(PORT 4000^) ^& DISCORD BOT DI RDP
echo ============================================================================
echo.

if not exist "%ROOT_DIR%\.env" (
  echo [ERROR] File .env tidak ditemukan. Jalankan 1-setup-rdp.bat terlebih dahulu.
  pause
  exit /b 1
)

if not exist "%ROOT_DIR%\apps\api\dist\server.js" (
  echo [INFO] Build API belum ditemukan. Menjalankan 1-setup-rdp.bat otomatis...
  call "%~dp01-setup-rdp.bat"
  if errorlevel 1 exit /b 1
)

if not exist "%ROOT_DIR%\apps\bot\dist\index.js" (
  echo [ERROR] Build Bot belum ditemukan. Jalankan 1-setup-rdp.bat terlebih dahulu.
  pause
  exit /b 1
)

echo [CEK] Memeriksa MariaDB di 127.0.0.1:3306...
powershell -NoProfile -Command "$c = New-Object System.Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 3306); $c.Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo [PERINGATAN] MariaDB ^(port 3306^) belum terdeteksi aktif!
  echo              Pastikan service MariaDB sudah berjalan di RDP ^(cek Services / HeidiSQL^).
  echo.
) else (
  echo [OK] MariaDB port 3306 aktif.
)

echo [START] Membuka jendela GAS-API ^(http://0.0.0.0:4000/api/v1^)...
start "GAS-API" cmd /k call "%~f0" --run-api

echo [WAIT] Menunggu API siap ^(3 detik^)...
timeout /t 3 /nobreak >nul

echo [START] Membuka jendela GAS-BOT ^(Discord Bot^)...
start "GAS-BOT" cmd /k call "%~f0" --run-bot

echo.
echo [OK] GAS-API dan GAS-BOT sudah dijalankan di 2 jendela terpisah ^(auto-restart^).
echo      - Verifikasi status : jalankan 5-cek-status.bat
echo      - Matikan semua     : jalankan 4-stop-all.bat
echo      - Mode background   : jalankan 3-start-background.bat ^(tanpa PM2^)
echo.
timeout /t 4 >nul
exit /b 0

:run_api
title GAS-API
cd /d "%ROOT_DIR%\apps\api"
:api_loop
echo.
echo [%DATE% %TIME%] [GAS-API] Starting Backend API on port 4000...
node "%ROOT_DIR%\apps\api\dist\server.js"
echo [%DATE% %TIME%] [GAS-API] Proses berhenti ^(exit %ERRORLEVEL%^). Restart dalam 5 detik...
timeout /t 5 /nobreak >nul
goto :api_loop

:run_bot
title GAS-BOT
cd /d "%ROOT_DIR%\apps\bot"
:bot_loop
echo.
echo [%DATE% %TIME%] [GAS-BOT] Starting Discord Bot...
node "%ROOT_DIR%\apps\bot\dist\index.js"
echo [%DATE% %TIME%] [GAS-BOT] Proses berhenti ^(exit %ERRORLEVEL%^). Restart dalam 5 detik...
timeout /t 5 /nobreak >nul
goto :bot_loop
