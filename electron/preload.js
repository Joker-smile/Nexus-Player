const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  minimizeWindow: () => ipcRenderer.send('window-minimize'),
  maximizeWindow: () => ipcRenderer.send('window-maximize'),
  closeWindow: () => ipcRenderer.send('window-close'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window-toggle-always-on-top'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  onMaximizedChange: (callback) => {
    ipcRenderer.on('window-maximized-change', (_event, isMaximized) => callback(isMaximized));
  },
  initLiveTv: () => ipcRenderer.invoke('hdrip-init'),
  getLiveChannels: () => ipcRenderer.invoke('hdrip-get-channels'),
  getLiveStream: (channelId) => ipcRenderer.invoke('hdrip-get-stream', channelId),
  getLiveStreamProxyUrl: (url) => ipcRenderer.invoke('hdrip-proxy-url', url),
  getStreamProxyUrl: (url) => ipcRenderer.invoke('stream-proxy-url', url),
  openExternal: (url) => ipcRenderer.invoke('open-external', url)
});
