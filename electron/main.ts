import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { ChildProcess, execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';

let mainWindow: BrowserWindow | null = null;
let backendProcess: ChildProcess | null = null;
let isShuttingDown = false;
const BACKEND_PORT = 18765;

function resolveBackendLaunch(): { cmd: string; args: string[]; cwd: string } {
  // 1. Packaged Standalone Windows App (zero Python required on user's machine!)
  if (app.isPackaged) {
    const packagedExe = path.join(process.resourcesPath, 'engine', 'mgphoto-engine.exe');
    if (fs.existsSync(packagedExe)) {
      return {
        cmd: packagedExe,
        args: [],
        cwd: path.dirname(packagedExe),
      };
    }
  }

  const rootDir = path.resolve(__dirname, '..');

  // 2. Local standalone build (if PyInstaller engine was built locally)
  const localStandaloneExe = path.join(
    rootDir,
    'backend',
    'dist',
    'mgphoto-engine',
    'mgphoto-engine.exe'
  );
  if (fs.existsSync(localStandaloneExe)) {
    return {
      cmd: localStandaloneExe,
      args: [],
      cwd: path.dirname(localStandaloneExe),
    };
  }

  // 3. Development mode (.venv Python)
  const backendDir = path.join(rootDir, 'backend');
  const scriptPath = path.join(backendDir, 'main.py');
  const venvPython = path.join(backendDir, '.venv', 'Scripts', 'python.exe');
  const pythonExe = fs.existsSync(venvPython) ? venvPython : 'python';

  return {
    cmd: pythonExe,
    args: [scriptPath],
    cwd: backendDir,
  };
}

function sendGracefulShutdownRequest(timeoutMs = 1200): Promise<void> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: BACKEND_PORT,
        path: '/api/system/shutdown',
        method: 'POST',
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve());
      }
    );
    req.on('error', () => resolve());
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.end();
  });
}

function forceKillProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
    } else {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

function startBackend() {
  if (backendProcess) return;
  const { cmd, args, cwd } = resolveBackendLaunch();

  backendProcess = spawn(cmd, args, {
    cwd,
    env: {
      ...process.env,
      MGPHOTO_PORT: String(BACKEND_PORT),
      PYTHONUNBUFFERED: '1',
    },
    windowsHide: true,
  });

  backendProcess.stdout?.on('data', (data) => {
    console.log(`[mgPhoto Engine] ${data.toString().trim()}`);
  });
  backendProcess.stderr?.on('data', (data) => {
    console.error(`[mgPhoto Engine] ${data.toString().trim()}`);
  });
  backendProcess.on('exit', (code, signal) => {
    console.log(`[mgPhoto Engine] exited (code=${code}, signal=${signal})`);
    backendProcess = null;
  });
}

async function stopBackendGracefully(): Promise<void> {
  const proc = backendProcess;
  if (!proc) return;
  const pid = proc.pid;
  backendProcess = null;

  // 1. Ask FastAPI to cancel running batch jobs, unload DirectML sessions & release thread pools
  await sendGracefulShutdownRequest(1200);

  // 2. Signal process termination and wait briefly for clean exit
  const exited = new Promise<boolean>((resolve) => {
    if (proc.exitCode !== null || proc.killed) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), 1500);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve(true);
    }
  });

  const cleanExit = await exited;
  // 3. Guarantee zero zombie Python processes on Windows via taskkill /T /F
  if (!cleanExit && pid) {
    await forceKillProcessTree(pid);
  }
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'dist', 'mgPhotoIcon.png'),
    path.join(__dirname, '..', 'public', 'mgPhotoIcon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#0B0F19',
    title: 'mgPhoto — See More. Create Better.',
    icon: resolveAppIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';
  if (isDev && fs.existsSync(path.join(__dirname, '..', 'vite.config.ts'))) {
    mainWindow.loadURL('http://localhost:5173').catch(() => {
      mainWindow?.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  startBackend();
  createWindow();

  ipcMain.handle('dialog:selectFolder', async (_event, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Chọn thư mục',
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:selectPhotoFiles', async (_event, title?: string) => {
    if (!mainWindow) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Chọn ảnh để chỉnh sửa (JPEG, PNG, RAW)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Tất cả ảnh (JPEG, PNG, RAW)',
          extensions: [
            'jpg',
            'jpeg',
            'png',
            'webp',
            'tif',
            'tiff',
            'bmp',
            'cr2',
            'cr3',
            'nef',
            'arw',
            'dng',
            'raf',
            'orf',
            'rw2',
            'pef',
            'srw',
          ],
        },
        { name: 'Tất cả tệp', extensions: ['*'] },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths;
  });

  ipcMain.handle('dialog:selectImageFile', async (_event, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Chọn tệp hình ảnh PNG',
      properties: ['openFile'],
      filters: [{ name: 'Hình ảnh', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('shell:openFolder', async (_event, folderPath: string) => {
    if (folderPath && fs.existsSync(folderPath)) {
      await shell.openPath(folderPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:getBackendUrl', async () => {
    return `http://127.0.0.1:${BACKEND_PORT}`;
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (isShuttingDown) return;
  if (backendProcess) {
    event.preventDefault();
    isShuttingDown = true;
    stopBackendGracefully().finally(() => {
      app.quit();
    });
  }
});
