import type { VideoDetail } from '../types/video';
import { formatDate, formatTime } from '../utils/time';

export interface WatchHistoryItem {
  videoId: string;
  videoTitle: string;
  cover: string;
  type: string;
  lineIdx: number;
  lineName: string;
  epName: string;
  epUrl: string;
  currentTime: number;
  duration: number;
  updatedAt: number; // timestamp
}

export interface FavoriteItem {
  video: VideoDetail;
  addedAt: number;
  lastWatchEpName?: string;
  lastWatchTime?: number;
}

const FAVORITES_KEY = 'NEXUS_FAVORITES_LIST';
const HISTORY_KEY = 'NEXUS_WATCH_HISTORY_LIST';
const MAX_HISTORY = 100;

// 内存缓存：避免每次 timeupdate 都重新 JSON.parse 整个列表
let favoritesCache: FavoriteItem[] | null = null;
let historyCache: WatchHistoryItem[] | null = null;

function readJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch (e) {
    console.warn(`读取本地数据失败 (${key}):`, e);
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn(`写入本地数据失败 (${key}):`, e);
    return false;
  }
}

/**
 * 追番只需要展示与重新检索所需的元信息，不必保存完整剧集列表，
 * 避免大剧集撑爆 localStorage 配额。
 */
function toFavoriteVideo(video: VideoDetail): VideoDetail {
  return {
    id: video.id,
    title: video.title,
    cover: video.cover,
    type: video.type,
    year: video.year,
    area: video.area,
    actor: video.actor,
    director: video.director,
    desc: video.desc,
    remarks: video.remarks,
    updateTime: video.updateTime,
    lines: [],
  };
}

export class UserLibraryService {
  // --- 追番 (收藏) 管理 ---

  static getFavorites(): FavoriteItem[] {
    if (favoritesCache === null) {
      const parsed = readJson<FavoriteItem[]>(FAVORITES_KEY, []);
      favoritesCache = Array.isArray(parsed) ? parsed : [];
    }
    return favoritesCache;
  }

  static isFavorite(videoId: string): boolean {
    return this.getFavorites().some(item => item.video.id === videoId);
  }

  static toggleFavorite(video: VideoDetail): boolean {
    const list = this.getFavorites();
    const idx = list.findIndex(item => item.video.id === video.id);
    let isAdded = false;

    if (idx !== -1) {
      list.splice(idx, 1);
      isAdded = false;
    } else {
      list.unshift({
        video: toFavoriteVideo(video),
        addedAt: Date.now(),
      });
      isAdded = true;
    }

    if (!writeJson(FAVORITES_KEY, list)) {
      // 配额不足时丢弃一半最旧收藏后重试一次
      list.splice(Math.max(1, Math.ceil(list.length / 2)));
      writeJson(FAVORITES_KEY, list);
    }
    return isAdded;
  }

  static removeFavorite(videoId: string): void {
    const list = this.getFavorites().filter(item => item.video.id !== videoId);
    favoritesCache = list;
    writeJson(FAVORITES_KEY, list);
  }

  // --- 观看记录 管理 ---

  static getHistory(): WatchHistoryItem[] {
    if (historyCache === null) {
      const parsed = readJson<WatchHistoryItem[]>(HISTORY_KEY, []);
      const rawList = Array.isArray(parsed) ? parsed : [];
      const cleaned = rawList.filter(
        h => h && typeof h.videoId === 'string' && !h.videoId.startsWith('live_') && !String(h.type || '').startsWith('电视直播')
      );
      if (cleaned.length !== rawList.length) {
        writeJson(HISTORY_KEY, cleaned);
      }
      historyCache = cleaned;
    }
    return historyCache;
  }

  static saveWatchHistory(item: Omit<WatchHistoryItem, 'updatedAt'>): void {
    if (!item.videoId || !item.epUrl) return;
    if (item.videoId.startsWith('live_') || String(item.type || '').startsWith('电视直播')) return;
    const history = this.getHistory();

    // 同一影片只保留最近一条记录
    const existingIdx = history.findIndex(h => h.videoId === item.videoId);
    const record: WatchHistoryItem = {
      ...item,
      updatedAt: Date.now(),
    };

    if (existingIdx !== -1) {
      history.splice(existingIdx, 1);
    }
    history.unshift(record);

    if (history.length > MAX_HISTORY) {
      history.length = MAX_HISTORY;
    }

    if (!writeJson(HISTORY_KEY, history)) {
      // 配额不足时保留最近 30 条重试
      history.length = Math.min(history.length, 30);
      writeJson(HISTORY_KEY, history);
    }
  }

  static getProgress(videoId: string, epUrl?: string): WatchHistoryItem | null {
    const history = this.getHistory();
    if (epUrl) {
      return history.find(h => h.videoId === videoId && h.epUrl === epUrl) || null;
    }
    return history.find(h => h.videoId === videoId) || null;
  }

  static removeHistoryItem(videoId: string): void {
    historyCache = this.getHistory().filter(h => h.videoId !== videoId);
    writeJson(HISTORY_KEY, historyCache);
  }

  static clearHistory(): void {
    historyCache = [];
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(HISTORY_KEY);
      } catch (e) {}
    }
  }

  // 格式化秒数为 mm:ss 或 hh:mm:ss
  static formatTime(seconds: number): string {
    return formatTime(seconds);
  }

  // 格式化时间戳为相对时间或年月日
  static formatDate(timestamp: number): string {
    return formatDate(timestamp);
  }
}
