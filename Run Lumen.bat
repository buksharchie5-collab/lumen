@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org then run this again.
  pause
  exit /b 1
)
if not exist node_modules\electron\dist (
  echo First run: installing Electron, this takes about a minute...
  call npm install --no-audit --no-fund
  call node node_modules\electron\install.js
)
start "" node_modules\.bin\electron.cmd .
