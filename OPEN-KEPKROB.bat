@echo off
rem KepKrob - open the program in the default web browser (double-click to run)
rem Opens index.html directly from this folder so it keeps using the data already saved on this computer.
cd /d "%~dp0"
if not exist "%~dp0index.html" (
  echo index.html not found in %~dp0
  pause
  exit /b 1
)
start "" "%~dp0index.html"
