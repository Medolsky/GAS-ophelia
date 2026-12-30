@echo off
setlocal EnableExtensions
chcp 65001 >nul

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
set "LOG_DIR=%ROOT_DIR%\rdp\logs"
call "%~dp0_use-node.bat"

if /i "%~1"=="--bg-api" goto :bg_api
if /i "%~1"=="--bg-bot" goto :bg_bot

title GAS RDP - 3. Start Background 24/7 (Tanpa PM2)
cd /d "%ROOT_DIR%"

echo ============================================================================
echo   OPHELIA GAS - START BACKGROUND 24/7 ^(NATIVE WINDOWS - ZERO INSTALL^)
echo ============================================================================
echo.

if not exist "%ROOT_DIR%\.env" (
  echo [ERROR] File .env tidak ditemukan. Jalankan 1-setup-rdp.bat terlebih dahulu.
  pause
  exit /b 1
)

if not exist "%ROOT_DIR%\apps\api\dist\server.js" (
  echo [ERROR] Build belum tersedia. Jalankan 1-setup-rdp.bat terlebih dahulu.
  pause
  exit /b 1
)

if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"

echo [CEK] Memeriksa MariaDB di 127.0.0.1:3306...
powershell -NoProfile -Command "$c = New-Object System.Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 3306); $c.Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo [PERINGATAN] MariaDB ^(port 3306^) belum terdeteksi aktif!
) else (
  echo [OK] MariaDB port 3306 aktif.
)

echo [INFO] Menghentikan instance GAS lama jika masih berjalan...
call "%~dp04-stop-all.bat" --quiet

echo [START] Menjalankan GAS-API di background ^(auto-restart^)...
powershell -NoProfile -Command "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','""%~f0"" --bg-api' -WindowStyle Hidden"

timeout /t 3 /nobreak >nul

echo [START] Menjalankan GAS-BOT di background ^(auto-restart^)...
powershell -NoProfile -Command "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','""%~f0"" --bg-bot' -WindowStyle Hidden"

echo.
echo [OK] GAS-API dan GAS-BOT berjalan di background tanpa jendela CMD!
echo      Log API : %LOG_DIR%\api.log
echo      Log Bot : %LOG_DIR%\bot.log
echo      Cek     : jalankan 5-cek-status.bat
echo      Stop    : jalankan 4-stop-all.bat
echo.
pause
exit /b 0

:bg_api
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
cd /d "%ROOT_DIR%\apps\api"
:bg_api_loop
echo [%DATE% %TIME%] [GAS-API] Starting Backend API...>> "%LOG_DIR%\api.log"
node "%ROOT_DIR%\apps\api\dist\server.js" >> "%LOG_DIR%\api.log" 2>&1
echo [%DATE% %TIME%] [GAS-API] Exited (%ERRORLEVEL%), restarting in 5s...>> "%LOG_DIR%\api.log"
timeout /t 5 /nobreak >nul
goto :bg_api_loop

:bg_bot
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%"
cd /d "%ROOT_DIR%\apps\bot"
:bg_bot_loop
echo [%DATE% %TIME%] [GAS-BOT] Starting Discord Bot...>> "%LOG_DIR%\bot.log"
node "%ROOT_DIR%\apps\bot\dist\index.js" >> "%LOG_DIR%\bot.log" 2>&1
echo [%DATE% %TIME%] [GAS-BOT] Exited (%ERRORLEVEL%), restarting in 5s...>> "%LOG_DIR%\bot.log"
timeout /t 5 /nobreak >nul
goto :bg_bot_loop
