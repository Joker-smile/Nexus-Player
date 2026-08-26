export interface VideoSource {
  id: string;
  name: string;
  url: string; // 视频列表接口
  parserUrl: string; // 视频源接口 (解析/播放)
  isActive: boolean;
}

const STORAGE_KEY = 'NEXUS_PLAYER_VIDEO_SOURCES';
Boolean((import.meta as any).env?.DEV);
const DEFAULT_SOURCES: VideoSource[] = [
  {
    id: 'lz',
    name: '量子资源 (💎 1080P)',
    url: 'https://cj.lziapi.com/api.php/provide/vod/',
    parserUrl: 'https://jx.jsonplayer.com/player/?url=',
    isActive: true,
  },
  {
    id: 'gs',
    name: '光速资源 (✨ 720P)',
    url: 'https://api.guangsuapi.com/api.php/provide/vod/',
    parserUrl: 'https://jx.jsonplayer.com/player/?url=',
    isActive: true,
  },
  {
    id: 'ff',
    name: '非凡资源 (⚡ 1080P)',
    url: 'https://api.ffzyapi.com/api.php/provide/vod/',
    parserUrl: 'https://jx.jsonplayer.com/player/?url=',
    isActive: true,
  }
];

export class SettingsService {
  static getSources(): VideoSource[] {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        let parsed: VideoSource[] = JSON.parse(stored);
        
        // 自动将旧数据缺失的 parserUrl 补全
        parsed = parsed.map(source => {
          if (!source.parserUrl) {
            const defaultMatch = DEFAULT_SOURCES.find(d => d.id === source.id);
            if (defaultMatch && defaultMatch.parserUrl) {
              return { ...source, parserUrl: defaultMatch.parserUrl };
            }
          }
          return source;
        });
        
        return parsed;
      }
    } catch (e) {
      console.warn('Failed to parse video sources from localStorage, using defaults.', e);
    }
    return [...DEFAULT_SOURCES];
  }

  static getActiveSources(): VideoSource[] {
    return this.getSources().filter(s => s.isActive);
  }

  static saveSources(sources: VideoSource[]) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sources));
  }

  static resetToDefault() {
    this.saveSources([...DEFAULT_SOURCES]);
  }

  static isUsingDefaultSources(): boolean {
    const current = this.getSources();
    if (current.length !== DEFAULT_SOURCES.length) return false;
    for (let i = 0; i < current.length; i++) {
      if (current[i].id !== DEFAULT_SOURCES[i].id || current[i].url !== DEFAULT_SOURCES[i].url) {
        return false;
      }
    }
    return true;
  }
}
