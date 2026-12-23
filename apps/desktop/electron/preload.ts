import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CHANNELS, type BackendState, type DesktopBridge } from './bridge';

const bridge: DesktopBridge = {
  getBackend: () => ipcRenderer.invoke(CHANNELS.get) as Promise<BackendState>,
  onBackend(listener) {
    const handler = (_event: IpcRendererEvent, state: BackendState) => listener(state);
    ipcRenderer.on(CHANNELS.changed, handler);
    return () => ipcRenderer.off(CHANNELS.changed, handler);
  },
  restartBackend: () => ipcRenderer.invoke(CHANNELS.restart) as Promise<void>,
  showDataFolder: () => ipcRenderer.invoke(CHANNELS.showData) as Promise<void>,
};

contextBridge.exposeInMainWorld('missionglass', bridge);
