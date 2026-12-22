@echo off
title PDF Toolkit - close this window to stop
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (
  echo The one-time setup has not been done yet. See backend\README.md.
  pause
  exit /b 1
)
"backend\.venv\Scripts\python.exe" "backend\start.py" %*
if errorlevel 1 pause
