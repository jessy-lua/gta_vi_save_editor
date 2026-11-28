@echo off
setlocal
cd /d "%~dp0"

rem Build the Electron desktop version for Windows.
rem Output lands in release\: NSIS setup, portable zip and win-unpacked.
rem If the output folder is locked (EBUSY - an app holding app.asar open),
rem the build retries in fresh folders automatically.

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

echo Building web bundle...
call npm run build:web
if errorlevel 1 exit /b 1

echo Packaging Electron app...
set OUT=release
call npm run build:electron:win
if not errorlevel 1 goto :packaged

echo.
echo [!] %OUT%\ is locked - EBUSY - an app is holding files inside it.
set OUT=release-fresh
echo     Retrying with the output folder %OUT%\ ...
call npx electron-builder --win -c.directories.output=%OUT%
if not errorlevel 1 goto :packaged

set OUT=release-%RANDOM%
echo     Retrying with the output folder %OUT%\ ...
call npx electron-builder --win -c.directories.output=%OUT%
if not errorlevel 1 goto :packaged

echo [!] Still locked. Close any app that has files open inside the release
echo     folders - for example an editor showing app.asar - and try again.
exit /b 1

:packaged
echo.
echo Done. Build output is in %OUT%\:
echo   ViceForge-Setup-0.1.0.exe     installer
echo   ViceForge Save Editor-0.1.0-win.zip     portable
endlocal
