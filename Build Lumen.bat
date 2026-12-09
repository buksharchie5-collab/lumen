@echo off
cd /d "%~dp0"
title Building Lumen
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org then run this again.
  pause
  exit /b 1
)

echo [1/3] Installing build tools...
call npm install --no-audit --no-fund
if errorlevel 1 goto fail

echo [2/3] Downloading Electron...
call node node_modules\electron\install.js
if errorlevel 1 goto fail

echo [3/3] Building the installer (takes a couple of minutes)...
call npm run dist
if errorlevel 1 goto fail

echo.
echo Done! Opening the dist folder. Run the Lumen-Setup .exe inside it.
start "" "%~dp0dist"
pause
exit /b 0

:fail
echo.
echo Something went wrong. If you see "Cannot create symbolic link", right-click this file and choose "Run as administrator".
echo Otherwise screenshot this window and send it to Claude.
pause
exit /b 1
