export interface VideoSource {
  id: string;
  name: string;
  url: string; // 视频列表接口
  isActive: boolean;
}

const STORAGE_KEY = 'NEXUS_PLAYER_VIDEO_SOURCES';
const SOURCES_VERSION_KEY = 'NEXUS_PLAYER_VIDEO_SOURCES_VERSION';
const SOURCES_VERSION = 2;
const DEFAULT_SOURCES: VideoSource[] = [
  {
    id: 'lz',
    name: '量子资源 (💎 1080P)',
    url: 'https://cj.lziapi.com/api.php/provide/vod/',
    isActive: true,
  },
  {
    id: 'gs',
    name: '光速资源 (✨ 720P)',
    url: 'https://api.guangsuapi.com/api.php/provide/vod/',
    isActive: true,
  },
  {
    id: 'ff',
    name: '非凡资源 (⚡ 1080P)',
    url: 'https://api.ffzyapi.com/api.php/provide/vod/',
    isActive: true,
  },
  {
    id: '360',
    name: '360资源 (🎬 1080P)',
    url: 'https://360zy.com/api.php/provide/vod/',
    isActive: true,
  },
  {
    id: 'hy',
    name: '虎牙资源 (🔥 1080P)',
    url: 'https://www.huyaapi.com/api.php/provide/vod/',
    isActive: true,
  }
];

export class SettingsService {
  static getSources(): VideoSource[] {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        let parsed: VideoSource[] = JSON.parse(stored);

        // 版本迁移：老用户 localStorage 里没有后来新增的默认源，
        // 在这里补一次（只补缺失项，不覆盖用户自定义/停用状态）。
        const storedVersion = Number(localStorage.getItem(SOURCES_VERSION_KEY) || '1');
        if (storedVersion < SOURCES_VERSION) {
          const existingIds = new Set(parsed.map(s => s.id));
          const additions = DEFAULT_SOURCES.filter(s => !existingIds.has(s.id));
          if (additions.length > 0) {
            parsed = [...parsed, ...additions];
            localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
          }
          localStorage.setItem(SOURCES_VERSION_KEY, String(SOURCES_VERSION));
        }
        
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
    try {
      localStorage.setItem(SOURCES_VERSION_KEY, String(SOURCES_VERSION));
    } catch (e) {}
  }
}
