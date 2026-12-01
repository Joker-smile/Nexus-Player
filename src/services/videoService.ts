import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { VideoDetail } from '../types/video';
import { SettingsService, type VideoSource } from './settingsService';
import { countDistinctSourceGroups, dedupeVideos, mergeVideoLists, parsePlayLines } from '../utils/video';
import { cleanHtmlText, normalizeTitle } from '../utils/text';

const LATEST_CACHE_KEY = 'NEXUS_LATEST_CACHE_V2';
const LATEST_CACHE_TTL = 10 * 60 * 1000; // 10 分钟
const MULTI_LINE_TTL = 5 * 60 * 1000; // 5 分钟
// 单源补全超时：任一采集站挂起都不能拖住整轮多源搜索
const MULTI_LINE_SOURCE_TIMEOUT = 7000;
const MULTI_LINE_SOURCE_TIMEOUT_FORCE = 4500;

interface LatestCachePayload {
  savedAt: number;
  signature: string;
  data: VideoDetail[];
}

interface MultiLineCacheItem {
  data: VideoDetail;
  expiresAt: number;
}

/**
 * pc_player 核心服务类 (动态读取用户配置的视频源服务)
 */
export class VideoService {
  private static latestCache: LatestCachePayload | null = null;
  private static multiLineCache = new Map<string, MultiLineCacheItem>();
  private static multiLineInflight = new Map<string, Promise<VideoDetail>>();

  /**
   * 1. 最近更新视频列表接口
   * @param page 页码
   * @param forceRefresh 跳过缓存强制刷新
   */
  static async getLatestUpdates(page: number = 1, forceRefresh: boolean = false): Promise<VideoDetail[]> {
    const activeSources = SettingsService.getActiveSources();

    if (activeSources.length === 0) {
      console.warn('没有配置任何启用的视频源');
      return [];
    }

    if (page === 1 && !forceRefresh) {
      const cached = this.getCachedLatestUpdates();
      if (cached.length > 0) return cached;
    }

    try {
      // 并发请求所有源，使用最快返回的非空结果，降低首屏等待
      const tasks = activeSources.map(async source => {
        const list = await this.fetchMacCmsApi(source, { ac: 'detail', h: '24', pg: String(page) });
        if (list.length === 0) throw new Error('empty');
        return list;
      });

      let results: VideoDetail[] = [];
      try {
        results = await Promise.any(tasks);
      } catch {
        results = [];
      }

      const deduped = dedupeVideos(results);
      if (page === 1 && deduped.length > 0) {
        this.saveLatestCache(deduped);
      }
      return deduped;
    } catch (err) {
      console.error('[Web视频源] 获取最近更新失败:', err);
      return [];
    }
  }

  /**
   * 同步读取最近更新缓存，用于首屏秒开（stale-while-revalidate）。
   */
  static getCachedLatestUpdates(): VideoDetail[] {
    const signature = this.getSourcesSignature();
    if (
      this.latestCache &&
      Date.now() - this.latestCache.savedAt < LATEST_CACHE_TTL &&
      this.latestCache.signature === signature
    ) {
      return this.latestCache.data;
    }

    if (typeof localStorage === 'undefined') return [];

    try {
      const raw = localStorage.getItem(LATEST_CACHE_KEY);
      if (!raw) return [];
      const parsed: LatestCachePayload = JSON.parse(raw);
      if (
        parsed &&
        Array.isArray(parsed.data) &&
        parsed.data.length > 0 &&
        parsed.signature === signature &&
        Date.now() - parsed.savedAt < LATEST_CACHE_TTL
      ) {
        this.latestCache = parsed;
        return parsed.data;
      }
    } catch (e) {
      console.warn('[Web视频源] 读取首屏缓存失败:', e);
    }
    return [];
  }

  /**
   * 2. 搜索视频功能接口 (Web 端全网并发搜索)
   */
  static async searchVideos(keyword: string, page: number = 1): Promise<VideoDetail[]> {
    const query = keyword.trim();
    if (!query) {
      return this.getLatestUpdates(page);
    }

    const activeSources = SettingsService.getActiveSources();
    if (activeSources.length === 0) return [];

    try {
      const params = { ac: 'detail', wd: query, pg: String(page) };
      const promises = activeSources.map(source => this.fetchMacCmsApi(source, params));
      const resultsArrays = await Promise.all(promises);
      const merged = mergeVideoLists(...resultsArrays);

      // 搜索结果已经聚合了所有源的线路，写入缓存供选片时直接复用
      merged.forEach(item => this.setMultiLineCache(item));
      return merged;
    } catch (err) {
      console.error('[Web视频源] 搜索视频失败:', err);
      return [];
    }
  }

  /**
   * 确保选中的视频拥有多线路备份（带 5 分钟缓存与并发去重；forceRefresh 可在播放失败时强制拉取全网其余源）
   */
  static async ensureMultiLineVideo(video: VideoDetail, forceRefresh: boolean = false): Promise<VideoDetail> {
    if (!video) return video;

    const key = normalizeTitle(video.title);

    // 搜索结果 / 之前的补全结果直接复用
    if (!forceRefresh) {
      const cached = this.multiLineCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.data;
      }

      // 已经覆盖 2 个以上独立采集源时无需再次全网搜索。
      // 注意：同一采集站现在会返回「网页播放页 + m3u8 直链」两条线路，
      // 不能只按 lines.length 判断，否则会误以为已有多源备份而跳过补全。
      if (countDistinctSourceGroups(video.lines) >= 2) {
        this.setMultiLineCache(video);
        return video;
      }
    }

    const inflight = this.multiLineInflight.get(key);
    if (inflight) return inflight;

    const task = (async () => {
      const activeSources = SettingsService.getActiveSources();
      if (activeSources.length === 0) return video;

      try {
        const params = { ac: 'detail', wd: video.title.trim() };
        const timeout = forceRefresh ? MULTI_LINE_SOURCE_TIMEOUT_FORCE : MULTI_LINE_SOURCE_TIMEOUT;
        // 每个源独立超时：慢源不会阻塞整轮补全，避免「自动换源要等 20 秒」
        const resultsArrays = await Promise.all(
          activeSources.map(source =>
            this.withTimeout(this.fetchMacCmsApi(source, params), timeout)
          )
        );
        const validResults = resultsArrays.filter(
          (list): list is VideoDetail[] => Array.isArray(list) && list.length > 0
        );
        const merged = mergeVideoLists([video], ...validResults);
        const result = merged.length > 0 ? merged[0] : video;
        this.setMultiLineCache(result);
        return result;
      } catch (e) {
        return video;
      } finally {
        this.multiLineInflight.delete(key);
      }
    })();

    this.multiLineInflight.set(key, task);
    return task;
  }

  /**
   * 清空内存与本地缓存（视频源配置变更时调用）
   */
  static clearCache(): void {
    this.latestCache = null;
    this.multiLineCache.clear();
    this.multiLineInflight.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(LATEST_CACHE_KEY);
      } catch (e) {}
    }
  }

  private static getSourcesSignature(): string {
    return SettingsService.getActiveSources()
      .map(source => source.url)
      .sort()
      .join('|');
  }

  private static saveLatestCache(data: VideoDetail[]): void {
    this.latestCache = {
      savedAt: Date.now(),
      signature: this.getSourcesSignature(),
      data,
    };
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(LATEST_CACHE_KEY, JSON.stringify(this.latestCache));
    } catch (e) {
      // 缓存写入失败不影响主流程
    }
  }

  private static setMultiLineCache(video: VideoDetail): void {
    const key = normalizeTitle(video.title);
    if (!key) return;
    this.multiLineCache.set(key, {
      data: video,
      expiresAt: Date.now() + MULTI_LINE_TTL,
    });
  }

  /**
   * 给任意 Promise 加超时（超时/异常都返回 null），用于多源并发时隔离慢源。
   */
  private static withTimeout<T>(task: Promise<T>, ms: number): Promise<T | null> {
    return new Promise(resolve => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(null);
      }, ms);
      const finish = (value: T | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      task.then(value => finish(value), () => finish(null));
    });
  }

  /**
   * HTTP 请求解析 MacCMS 格式视频源
   */
  private static async fetchMacCmsApi(source: VideoSource, queryParams: Record<string, string>): Promise<VideoDetail[]> {
    const endpoint = source.url;
    if (!endpoint) return [];
    const queryString = new URLSearchParams(queryParams).toString();
    const fullUrl = `${endpoint}?${queryString}`;

    try {
      let data: any = null;

      if (Capacitor.isNativePlatform()) {
        try {
          // 使用原生 HTTP 绕过 CORS 限制
          const response = await CapacitorHttp.get({
            url: fullUrl,
            headers: { 'Accept': 'application/json' }
          });

          if (typeof response.data === 'string') {
            const text = response.data;
            if (text && text.includes('{')) {
              const cleanJsonStr = text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1);
              data = JSON.parse(cleanJsonStr);
            }
          } else if (typeof response.data === 'object' && response.data !== null) {
            // Capacitor 已自动解析为对象，直接使用，避免重复序列化
            data = response.data;
          }
        } catch (e) {
          console.warn('[CapacitorHttp] 原生 GET 异常:', e);
        }
      }

      // 如果原生未响应或处于 Web / Electron 环境，使用标准 fetch 降级
      if (!data) {
        const isDev = Boolean(import.meta.env.DEV);
        const isElectron = typeof window !== 'undefined' && Boolean(window.electronAPI);
        let fetchUrl = fullUrl;

        // 网页开发模式下，利用 Vite 配置的 universal proxy 解决跨域
        if (isDev && !isElectron) {
          fetchUrl = `/api/proxy?url=${encodeURIComponent(fullUrl)}`;
        }

        const res = await fetch(fetchUrl, {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
        });
        if (res.ok) {
          const text = await res.text();
          if (text && text.includes('{')) {
            const cleanJsonStr = text.substring(text.indexOf('{'), text.lastIndexOf('}') + 1);
            data = JSON.parse(cleanJsonStr);
          }
        }
      }

      if (data && data.list && Array.isArray(data.list)) {
        return data.list.map((item: any) => this.formatNativeAppItem(item));
      }
      return [];
    } catch (err) {
      console.warn(`[Web视频源] 请求异常 (${fullUrl}):`, err);
      return [];
    }
  }

  /**
   * 格式化视频数据模型 (包含更新时间与最新剧集集数)
   */
  private static formatNativeAppItem(item: any): VideoDetail {
    const rawPlayUrl = item.vod_play_url || '';
    const rawFromStr = item.vod_play_from || '极速专线';
    const lines = parsePlayLines(rawPlayUrl, rawFromStr);

    let timeStr = item.vod_time || '';
    if (timeStr && timeStr.length >= 16) {
      timeStr = timeStr.substring(0, 16);
    }

    let remarksStr = cleanHtmlText(item.vod_remarks || '');
    if (!remarksStr && lines.length > 0 && lines[0].episodes.length > 0) {
      const eps = lines[0].episodes;
      remarksStr = `更新至 ${eps[eps.length - 1].name}`;
    }
    if (!remarksStr) remarksStr = '已完结';

    return {
      id: String(item.vod_id || Math.random()),
      title: cleanHtmlText(item.vod_name || '') || '未命名影视',
      cover: item.vod_pic || '',
      type: cleanHtmlText(item.type_name || '') || '影视',
      year: cleanHtmlText(item.vod_year || '') || '2024',
      area: cleanHtmlText(item.vod_area || '') || '全网',
      actor: cleanHtmlText(item.vod_actor || ''),
      director: cleanHtmlText(item.vod_director || ''),
      desc: cleanHtmlText(item.vod_content || '') || '暂无详细简介',
      remarks: remarksStr,
      updateTime: timeStr,
      lines: lines,
    };
  }
}
