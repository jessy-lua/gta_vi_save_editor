@echo off
setlocal
cd /d "%~dp0"

rem Build the web version (dist\ folder, ready to upload to any static host).

where node >nul 2>nul
if errorlevel 1 (
  echo [!] Node.js is not installed or not on PATH. Install it from https://nodejs.org
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)

echo Building web version...
call npm run build:web
if errorlevel 1 exit /b 1

echo.
echo Done. Deploy the dist\ folder.
endlocal
