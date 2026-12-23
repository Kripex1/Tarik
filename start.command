#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! python3 -c 'import sys;sys.exit(sys.version_info<(3,11))' 2>/dev/null; then
  echo "Tarik needs Python 3.11 or newer. Install it from https://www.python.org/downloads/ and run this again."
  exit 1
fi
if [ ! -x .venv/bin/python ]; then
  echo "Setting up for the first time. This takes a few minutes."
  python3 -m venv .venv || exit 1
fi
echo "Checking for updates to the download engine..."
.venv/bin/python -m pip install -q --disable-pip-version-check -U -r requirements.txt || echo "Could not update. Trying to start with what is already installed."
exec .venv/bin/python app.py
