@echo off
rem KepKrob - update from Git (git pull) then open the program in the default web browser.
rem Opens index.html from this folder so it keeps using the data already saved on this computer.
chcp 65001 >nul
cd /d "%~dp0"
if not exist "%~dp0index.html" (
  echo index.html not found in %~dp0
  pause
  exit /b 1
)

if not exist "%~dp0.git" goto open
where git >nul 2>&1
if errorlevel 1 goto open

rem R0: enable rule checks from program-rules.json
git config core.hooksPath .githooks

echo Checking for a new version on GitHub...
git pull --ff-only
if errorlevel 1 (
  echo.
  echo [!] Could not update automatically. Opening the current version.
  echo     Use UPDATE.bat - menu 2 to update.
  timeout /t 5 >nul
)

:open
start "" "%~dp0index.html"
