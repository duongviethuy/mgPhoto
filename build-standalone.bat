@echo off
title Dong goi mgPhoto Standalone (.EXE cho moi may Windows - Khong can cai Python)
cd /d "%~dp0"
set ELECTRON_RUN_AS_NODE=

echo ======================================================================
echo [1/3] Cai dat PyInstaller va electron-builder (neu chua co)...
echo ======================================================================
backend\.venv\Scripts\python.exe -m pip install pyinstaller
call npm.cmd install

echo ======================================================================
echo [2/3] Dong goi Engine xu ly anh ^& AI DirectML thanh mgphoto-engine.exe...
echo       (Khong can Python hay CUDA tren may nguoi dung!)
echo ======================================================================
pushd backend
.venv\Scripts\pyinstaller.exe --noconfirm --clean --onedir --noconsole ^
  --name mgphoto-engine ^
  --add-data "models\retinaface_10g.onnx;models" ^
  --add-data "models\yoloface_8n.onnx;models" ^
  --add-data "models\face_detection_yunet_2023mar.onnx;models" ^
  --add-data "models\face_landmarker.task;models" ^
  --collect-all onnxruntime ^
  --collect-all mediapipe ^
  --collect-all rawpy ^
  --hidden-import uvicorn.logging ^
  --hidden-import uvicorn.loops.auto ^
  --hidden-import uvicorn.protocols.http.auto ^
  --hidden-import uvicorn.protocols.websockets.auto ^
  --hidden-import uvicorn.lifespan.on ^
  main.py
if errorlevel 1 (
    echo [LOI] Dong goi PyInstaller that bai!
    popd
    pause
    exit /b 1
)
popd

echo ======================================================================
echo [3/3] Dong goi bo cai Windows Installer ^& Portable vao thu muc release\...
echo ======================================================================
call npm.cmd run dist:win
if errorlevel 1 (
    echo [LOI] Dong goi Electron Builder that bai!
    pause
    exit /b 1
)

echo.
echo [HOAN TAT!] Bo cai dat .exe va ban Portable (khong can Python) da san sang tai:
echo   f:\mgPhoto\release\
pause
