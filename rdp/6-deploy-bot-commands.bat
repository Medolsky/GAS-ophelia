@echo off
setlocal EnableExtensions
chcp 65001 >nul
title GAS RDP - 6. Deploy Slash Commands Discord Bot

for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
cd /d "%ROOT_DIR%"
call "%~dp0_use-node.bat"

echo ============================================================================
echo   OPHELIA GAS - DEPLOY SLASH COMMANDS DISCORD BOT
echo ============================================================================
echo.

if not exist "%ROOT_DIR%\.env" (
  echo [ERROR] File .env tidak ditemukan.
  pause
  exit /b 1
)

set "PNPM_CMD=pnpm"
where pnpm >nul 2>&1
if errorlevel 1 set "PNPM_CMD=npx --yes pnpm@10.34.9"

call %PNPM_CMD% bot:deploy
if errorlevel 1 (
  echo [ERROR] Gagal mendaftarkan slash commands. Cek DISCORD_BOT_TOKEN ^& DISCORD_CLIENT_ID di .env.
  pause
  exit /b 1
)

echo.
echo [OK] Slash commands Discord berhasil didaftarkan!
pause
exit /b 0
