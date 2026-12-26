import { contextBridge, ipcRenderer, webUtils } from 'electron';

export interface ElectronAPI {
  selectFolder: (title?: string) => Promise<string | null>;
  selectPhotoFiles: (title?: string) => Promise<string[]>;
  selectImageFile: (title?: string) => Promise<string | null>;
  openFolder: (folderPath: string) => Promise<boolean>;
  getBackendUrl: () => Promise<string>;
  getPathForFile: (file: File) => string;
}

contextBridge.exposeInMainWorld('mgElectron', {
  selectFolder: (title?: string) => ipcRenderer.invoke('dialog:selectFolder', title),
  selectPhotoFiles: (title?: string) => ipcRenderer.invoke('dialog:selectPhotoFiles', title),
  selectImageFile: (title?: string) => ipcRenderer.invoke('dialog:selectImageFile', title),
  openFolder: (folderPath: string) => ipcRenderer.invoke('shell:openFolder', folderPath),
  getBackendUrl: () => ipcRenderer.invoke('app:getBackendUrl'),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
} as ElectronAPI);
