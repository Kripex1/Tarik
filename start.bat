@echo off
title Tarik
cd /d "%~dp0"
set "PY="
py -3 -c "import sys;sys.exit(sys.version_info<(3,11))" >nul 2>&1 && set "PY=py -3"
if not defined PY python -c "import sys;sys.exit(sys.version_info<(3,11))" >nul 2>&1 && set "PY=python"
if not defined PY (
  echo Tarik needs Python 3.11 or newer.
  echo Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  echo Then open start.bat again.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  echo Setting up for the first time. This takes a few minutes.
  %PY% -m venv .venv
)
echo Checking for updates to the download engine...
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -U -r requirements.txt
if errorlevel 1 echo Could not update. Trying to start with what is already installed.
".venv\Scripts\python.exe" app.py
pause
