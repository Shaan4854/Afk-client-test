@echo off
title AFK Client
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is not installed. Get it from https://nodejs.org and run this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing packages, this takes a minute...
  call npm install
  if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )
)
echo Starting AFK Client. Your browser will open the dashboard.
echo Admin token is in the file data\admin-token (open it with Notepad). Keep this window open.
start "" http://127.0.0.1:3000
node manager.js
pause
