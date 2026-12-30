@echo off
setlocal EnableExtensions
chcp 65001 >nul
title GAS - 7. Pisahkan Paket Upload untuk RDP (MariaDB) dan FiveM

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
set "OUT_DIR=%ROOT_DIR%\dist-deploy"
set "RDP_PKG=%OUT_DIR%\gas-rdp"
set "FIVEM_PKG=%OUT_DIR%\fivem-gas_bridge"

echo ============================================================================
echo   OPHELIA GAS - PACKING FILE KHUSUS RDP ^(TANPA apps/web ^& node_modules^)
echo ============================================================================
echo   Output RDP    : %RDP_PKG%
echo   Output FiveM  : %FIVEM_PKG%
echo   SQL HeidiSQL  : %OUT_DIR%\gas_mysql_heidisql.sql
echo.

if exist "%OUT_DIR%" rmdir /s /q "%OUT_DIR%"
mkdir "%RDP_PKG%"
mkdir "%RDP_PKG%\apps"
mkdir "%RDP_PKG%\packages"
mkdir "%FIVEM_PKG%"

echo [1/4] Menyalin konfigurasi root workspace...
copy "%ROOT_DIR%\package.json" "%RDP_PKG%\" >nul
copy "%ROOT_DIR%\pnpm-lock.yaml" "%RDP_PKG%\" >nul
copy "%ROOT_DIR%\tsconfig.base.json" "%RDP_PKG%\" >nul

rem Tulis pnpm-workspace.yaml khusus RDP (tanpa apps/web agar ringan)
(
  echo packages:
  echo   - "packages/*"
  echo   - "apps/api"
  echo   - "apps/bot"
) > "%RDP_PKG%\pnpm-workspace.yaml"

echo [2/4] Menyalin apps/api, apps/bot, packages/shared, packages/db, dan rdp/...
robocopy "%ROOT_DIR%\apps\api" "%RDP_PKG%\apps\api" /E /XD node_modules dist exports >nul
robocopy "%ROOT_DIR%\apps\bot" "%RDP_PKG%\apps\bot" /E /XD node_modules dist >nul
robocopy "%ROOT_DIR%\packages\shared" "%RDP_PKG%\packages\shared" /E /XD node_modules dist >nul
robocopy "%ROOT_DIR%\packages\db" "%RDP_PKG%\packages\db" /E /XD node_modules dist >nul
robocopy "%ROOT_DIR%\rdp" "%RDP_PKG%\rdp" /E /XD logs runtime _node_tmp /XF node-portable.zip >nul

echo [3/4] Menyalin fivem/gas_bridge ^& file SQL HeidiSQL...
robocopy "%ROOT_DIR%\fivem\gas_bridge" "%FIVEM_PKG%\gas_bridge" /E /XF queue.json active_sessions.json >nul
if exist "%ROOT_DIR%\packages\db\sql\gas_mysql_heidisql.sql" (
  copy "%ROOT_DIR%\packages\db\sql\gas_mysql_heidisql.sql" "%OUT_DIR%\gas_mysql_heidisql.sql" >nul
)

echo [4/5] Membuat template .env di paket RDP...
copy "%ROOT_DIR%\rdp\.env.rdp.example" "%RDP_PKG%\.env.example" >nul

echo [5/5] Membuat file ZIP siap copy-paste ke RDP...
powershell -NoProfile -Command "Compress-Archive -Path '%RDP_PKG%\*' -DestinationPath '%OUT_DIR%\gas-rdp.zip' -Force; Compress-Archive -Path '%FIVEM_PKG%\gas_bridge' -DestinationPath '%OUT_DIR%\fivem-gas_bridge.zip' -Force"
if errorlevel 1 (
  echo [WARN] Gagal membuat ZIP, folder tetap tersedia di %OUT_DIR%
)

echo.
echo ============================================================================
echo   PACKING SELESAI! File siap copy-paste ke RDP di folder dist-deploy\:
echo   1. gas_mysql_heidisql.sql -^> Import ke MariaDB lewat HeidiSQL ^(F9^)
echo   2. gas-rdp.zip            -^> Ekstrak di RDP, lalu jalankan:
echo        rdp\0-buka-firewall-port-4000.bat ^(Run as administrator, 1x^)
echo        rdp\1-setup-rdp.bat  -^> edit .env -^> jalankan ulang 1-setup-rdp.bat
echo        rdp\3-start-background.bat ^(atau 2-start-rdp.bat^)
echo   3. fivem-gas_bridge.zip   -^> Ekstrak gas_bridge ke resources/ FiveM
echo   4. Di Vercel ^(Root Directory: apps/web^), isi 2 Env Vars:
echo        NEXT_PUBLIC_API_URL=/api/v1
echo        BACKEND_API_URL=http://IP_PUBLIC_RDP_ANDA:4000/api/v1
echo ============================================================================
pause
exit /b 0
