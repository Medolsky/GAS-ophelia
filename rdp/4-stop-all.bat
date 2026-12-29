@echo off
setlocal EnableExtensions
chcp 65001 >nul
if /i not "%~1"=="--quiet" title GAS RDP - 4. Stop Semua Service GAS

if /i not "%~1"=="--quiet" (
  echo ============================================================================
  echo   OPHELIA GAS - MENGHENTIKAN GAS-API ^& GAS-BOT ^(AMAN UNTUK FIVEM^)
  echo ============================================================================
  echo.
)

rem Tutup jendela CMD jika dijalankan via 2-start-rdp.bat
taskkill /FI "WINDOWTITLE eq GAS-API*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq GAS-BOT*" /T /F >nul 2>&1

rem Hentikan watchdog background & proses node KHUSUS GAS (tidak menyentuh FiveM / node lain)
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.CommandLine -match '--bg-api|--bg-bot|--run-api|--run-bot|apps[\\/]api[\\/]dist[\\/]server\.js|apps[\\/]bot[\\/]dist[\\/]index\.js') -and ($_.ProcessId -ne $PID) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"

if /i not "%~1"=="--quiet" (
  echo [OK] Semua proses GAS-API dan GAS-BOT telah dihentikan.
  echo.
  pause
)
exit /b 0
