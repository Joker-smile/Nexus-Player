/// <reference types="vite/client" />

interface ElectronLiveInitResult {
  success: boolean;
  cookie?: string;
  error?: string;
}

interface ElectronLiveChannelsResult {
  success: boolean;
  channels?: unknown[];
  error?: string;
}

interface ElectronLiveStreamResult {
  success: boolean;
  data?: {
    url?: string;
    rawUrl?: string;
    sig_ttl?: number;
    [key: string]: unknown;
  };
  error?: string;
}

interface ElectronAPI {
  isElectron: true;
  platform: string;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  toggleAlwaysOnTop: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => void;
  initLiveTv: () => Promise<ElectronLiveInitResult>;
  getLiveChannels: () => Promise<ElectronLiveChannelsResult>;
  getLiveStream: (channelId: number) => Promise<ElectronLiveStreamResult>;
  getLiveStreamProxyUrl: (url: string) => Promise<string>;
  getStreamProxyUrl: (url: string) => Promise<string>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
