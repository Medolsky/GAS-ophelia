@echo off
rem Helper internal: aktifkan Node.js Portable di rdp\runtime\ jika tersedia (tanpa install aplikasi!)
for %%I in ("%~dp0..") do set "ROOT_DIR=%%~fI"
set "PORTABLE_NODE_DIR=%ROOT_DIR%\rdp\runtime"
if exist "%PORTABLE_NODE_DIR%\node.exe" (
  set "PATH=%PORTABLE_NODE_DIR%;%PATH%"
)
