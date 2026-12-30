@echo off
setlocal EnableExtensions
chcp 65001 >nul
title GAS RDP - 1. Setup dan Build Backend ^& Bot

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
cd /d "%ROOT_DIR%"
call "%~dp0_use-node.bat"

echo ============================================================================
echo   OPHELIA GAS - SETUP ^& BUILD WINDOWS RDP ^(MariaDB + HeidiSQL^)
echo   Zero-Install: Otomatis pakai Node.js Portable di folder rdp\runtime\
echo ============================================================================
echo   Folder Project: %ROOT_DIR%
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [INFO] Node.js belum ada di RDP. Mengunduh Node.js v22 LTS Portable ^(.zip^)
  echo        ke folder "%ROOT_DIR%\rdp\runtime" ^(tanpa install aplikasi Windows^)...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_download-node.ps1" -RootDir "%ROOT_DIR%"
  if errorlevel 1 goto :node_err
  call "%~dp0_use-node.bat"
)

where node >nul 2>&1
if errorlevel 1 goto :node_err
for /f "delims=" %%v in ('node -v') do echo [OK] Node.js: %%v

where pnpm >nul 2>&1
if errorlevel 1 (
  if exist "%ROOT_DIR%\rdp\runtime\npm.cmd" (
    echo [INFO] Menyiapkan pnpm portable di rdp\runtime\...
    call "%ROOT_DIR%\rdp\runtime\npm.cmd" install -g pnpm@10.34.9 --prefix "%ROOT_DIR%\rdp\runtime" --no-audit --no-fund
    call "%~dp0_use-node.bat"
  )
)

set "PNPM_CMD=pnpm"
where pnpm >nul 2>&1
if errorlevel 1 (
  set "PNPM_CMD=npx --yes pnpm@10.34.9"
  echo [INFO] Menggunakan npx pnpm@10.34.9.
) else (
  for /f "delims=" %%v in ('pnpm -v') do echo [OK] pnpm: v%%v
)

if not exist "%ROOT_DIR%\.env" (
  echo.
  echo [PERINGATAN] File .env belum ditemukan di root folder!
  if exist "%ROOT_DIR%\rdp\.env.rdp.example" (
    copy "%ROOT_DIR%\rdp\.env.rdp.example" "%ROOT_DIR%\.env" >nul
    echo [INFO] Template disalin ke: %ROOT_DIR%\.env
    echo        Edit .env dulu ^(DATABASE_URL MariaDB, DISCORD_BOT_TOKEN,
    echo        PLAYTIME_RESET_PASSWORD^), lalu jalankan ulang script ini.
  )
  pause
  exit /b 1
)
echo [OK] File .env ditemukan.

echo.
echo [1/5] Install dependencies workspace...
if exist "%ROOT_DIR%\apps\web\package.json" (
  call %PNPM_CMD% install --frozen-lockfile
  if errorlevel 1 (
    call %PNPM_CMD% install
    if errorlevel 1 goto :install_err
  )
) else (
  call %PNPM_CMD% install
  if errorlevel 1 goto :install_err
)

echo.
echo [2/5] Generate Prisma Client...
call %PNPM_CMD% db:generate
if errorlevel 1 goto :build_err

echo.
echo [3/5] Build paket RDP ^(@gas/shared, @gas/db, @gas/api, @gas/bot^)...
call %PNPM_CMD% --filter @gas/shared build
if errorlevel 1 goto :build_err
call %PNPM_CMD% --filter @gas/db build
if errorlevel 1 goto :build_err
call %PNPM_CMD% --filter @gas/api build
if errorlevel 1 goto :build_err
call %PNPM_CMD% --filter @gas/bot build
if errorlevel 1 goto :build_err

echo.
echo [4/5] Cek koneksi MariaDB ^(127.0.0.1:3306^) ^& sinkronisasi tabel...
copy /Y "%ROOT_DIR%\.env" "%ROOT_DIR%\packages\db\.env" >nul 2>&1
for /f "usebackq tokens=1,* delims==" %%A in ("%ROOT_DIR%\.env") do (
  if /i "%%A"=="DATABASE_URL" set "DATABASE_URL=%%~B"
)

powershell -NoProfile -Command "$c = New-Object System.Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 3306); $c.Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
  echo [WARN] MariaDB di 127.0.0.1:3306 belum merespons!
  echo        Pastikan service MariaDB sudah berjalan di RDP, lalu import:
  echo        packages\db\sql\gas_mysql_heidisql.sql lewat HeidiSQL.
  goto :done_ok
)

call %PNPM_CMD% db:push
if errorlevel 1 (
  echo [WARN] db:push gagal. Jika tabel sudah di-import lewat HeidiSQL, lanjutkan ke seed di bawah.
)

echo.
set /p DO_SEED="[5/5] Jalankan seed awal database (role, akun superadmin, daftar gang)? [y/N]: "
if /i "%DO_SEED%"=="y" (
  call %PNPM_CMD% db:seed
  if errorlevel 1 (
    echo [WARN] db:seed gagal. Periksa pesan error di atas.
  ) else (
    echo [OK] Seed database selesai!
  )
) else (
  echo [SKIP] Seed dilewati.
)

:done_ok
echo.
echo ============================================================================
echo   SETUP RDP SELESAI!
echo   - Start dengan jendela CMD : rdp\2-start-rdp.bat
echo   - Start background 24/7    : rdp\3-start-background.bat ^(tanpa PM2^)
echo   - Cek status               : rdp\5-cek-status.bat
echo ============================================================================
pause
exit /b 0

:node_err
echo [ERROR] Gagal mengunduh Node.js Portable otomatis.
echo         Cek koneksi internet RDP, atau download manual zip Node v22 x64 dari nodejs.org
echo         lalu ekstrak isinya ^(node.exe, npm.cmd, dll^) ke folder: %ROOT_DIR%\rdp\runtime
pause
exit /b 1

:install_err
echo [ERROR] Install dependencies gagal.
pause
exit /b 1

:build_err
echo [ERROR] Proses build gagal. Periksa log error di atas.
pause
exit /b 1
