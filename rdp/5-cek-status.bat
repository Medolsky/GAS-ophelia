@echo off
setlocal EnableExtensions
chcp 65001 >nul
title GAS RDP - 5. Cek Status Service

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
cd /d "%ROOT_DIR%"

echo ============================================================================
echo   OPHELIA GAS - CEK STATUS RDP ^(MariaDB, API, BOT^)
echo ============================================================================
echo.

echo [1] MariaDB / MySQL ^(127.0.0.1:3306^):
powershell -NoProfile -Command "$c = New-Object System.Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 3306); $c.Close(); Write-Host '    [OK] MariaDB AKTIF di port 3306' -ForegroundColor Green } catch { Write-Host '    [MATI] MariaDB port 3306 tidak aktif! Cek Windows Services (MariaDB).' -ForegroundColor Red }; $svc = Get-Service | Where-Object { $_.Name -match 'maria|mysql' }; foreach ($s in $svc) { Write-Host ('    Service: ' + $s.Name + ' = ' + $s.Status) -ForegroundColor Cyan }"

echo.
echo [2] GAS API Health Live ^(http://127.0.0.1:4000/health/live^):
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:4000/health/live' -TimeoutSec 4; Write-Host ('    [OK] ' + ($r | ConvertTo-Json -Compress)) -ForegroundColor Green } catch { Write-Host '    [MATI] API port 4000 tidak merespons.' -ForegroundColor Red }"

echo.
echo [3] GAS API Database Ready ^(http://127.0.0.1:4000/health/ready^):
powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:4000/health/ready' -TimeoutSec 4; Write-Host ('    [OK] ' + ($r | ConvertTo-Json -Compress)) -ForegroundColor Green } catch { Write-Host '    [DEGRADED/MATI] API belum terhubung ke MariaDB.' -ForegroundColor Yellow }"

echo.
echo [4] Proses GAS Aktif ^(API ^& Discord Bot^):
powershell -NoProfile -Command "$procs = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'apps[\\/]api[\\/]dist[\\/]server\.js|apps[\\/]bot[\\/]dist[\\/]index\.js' }; if (-not $procs) { Write-Host '    Belum ada proses produksi GAS (dist/server.js / dist/index.js) berjalan.' -ForegroundColor Yellow } else { foreach ($p in $procs) { Write-Host ('    PID ' + $p.ProcessId + ' -> ' + $p.CommandLine) -ForegroundColor Green } }"

echo.
echo [5] File Penting untuk HeidiSQL ^& FiveM:
echo     SQL HeidiSQL : %ROOT_DIR%\packages\db\sql\gas_mysql_heidisql.sql
echo     FiveM Bridge : %ROOT_DIR%\fivem\gas_bridge
echo     Log Background: %ROOT_DIR%\rdp\logs\
echo.
pause
exit /b 0
