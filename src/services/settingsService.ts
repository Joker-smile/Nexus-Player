export interface VideoSource {
  id: string;
  name: string;
  url: string; // 视频列表接口
  isActive: boolean;
}

const STORAGE_KEY = 'NEXUS_PLAYER_VIDEO_SOURCES';
const SOURCES_VERSION_KEY = 'NEXUS_PLAYER_VIDEO_SOURCES_VERSION';
const LIVE_SOURCE_URL_KEY = 'NEXUS_PLAYER_LIVE_SOURCE_URL';
const SOURCES_VERSION = 2;

/** 默认 M3U 直播源地址（未保存自定义地址时自动使用） */
export const DEFAULT_LIVE_SOURCE_URL = 'https://freetv.us.ci/live.m3u';

/**
 * 默认源的港澳台补充列表：实测香港/澳门/台湾可播线路，
 * 与默认综合源按台名合并，并优先使用更快的直连线路。
 */
export const DEFAULT_LIVE_SUPPLEMENT_URLS = [
  'https://iptv-zb-zy.pages.dev/output/ipv4/result.m3u',
  'https://cdn.jsdelivr.net/gh/sammy0101/hk-iptv-auto@main/hk_live.m3u',
  'https://cdn.jsdelivr.net/gh/yy-niuma/live-tv@main/output/all_merged.m3u',
  'https://cdn.jsdelivr.net/gh/lbxxxtw2/iptv@master/output/tv.m3u',
];

/** 设置页可一键填入的港澳台优选源 */
export const HK_TW_LIVE_SOURCE_URL = DEFAULT_LIVE_SUPPLEMENT_URLS[0];

export function isValidLiveSourceUrl(url: string): boolean {
  try {
    const parsed = new URL(String(url || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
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

  /** 获取 M3U 直播源地址；未保存自定义地址时返回默认直播源 */
  static getLiveSourceUrl(): string {
    try {
      const stored = (localStorage.getItem(LIVE_SOURCE_URL_KEY) || '').trim();
      if (stored && isValidLiveSourceUrl(stored)) return stored;
    } catch (e) {}
    return DEFAULT_LIVE_SOURCE_URL;
  }

  /** 当前是否在使用内置默认直播源（此时会合并港澳台补充列表） */
  static isUsingDefaultLiveSource(): boolean {
    try {
      const stored = (localStorage.getItem(LIVE_SOURCE_URL_KEY) || '').trim();
      return !stored || stored === DEFAULT_LIVE_SOURCE_URL;
    } catch (e) {
      return true;
    }
  }

  /** 保存 M3U 直播源地址；传入空字符串时清除自定义配置并恢复默认 M3U 直播源 */
  static saveLiveSourceUrl(url: string) {
    const normalized = String(url || '').trim();
    if (!normalized) {
      localStorage.removeItem(LIVE_SOURCE_URL_KEY);
      return;
    }
    if (!isValidLiveSourceUrl(normalized)) {
      throw new Error('直播源地址必须是有效的 http(s) 链接');
    }
    localStorage.setItem(LIVE_SOURCE_URL_KEY, normalized);
  }

  static resetToDefault() {
    this.saveSources([...DEFAULT_SOURCES]);
    try {
      localStorage.setItem(SOURCES_VERSION_KEY, String(SOURCES_VERSION));
      localStorage.removeItem(LIVE_SOURCE_URL_KEY);
    } catch (e) {}
  }
}
