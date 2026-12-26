@echo off
title mgPhoto Studio
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=
set NODE_ENV=production
if not exist "node_modules\electron\dist\electron.exe" (
    echo [Loi] Khong tim thay Electron binary. Vui long kiem tra lai cai dat.
    pause
    exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
