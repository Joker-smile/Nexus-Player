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
const LATEST_SOURCE_TIMEOUT = 8000;
const SEARCH_SOURCE_TIMEOUT = 7000;
const SEARCH_SOURCE_RETRY_TIMEOUT = 5000;
const SEARCH_RETRY_DELAY = 250;
const SEARCH_CACHE_KEY = 'NEXUS_SEARCH_CACHE_V1';
const SEARCH_CACHE_TTL = 30 * 60 * 1000; // 30 分钟
const SEARCH_CACHE_MAX_ENTRIES = 12;
const SEARCH_CACHE_MAX_ITEMS = 40;
const SEARCH_CACHE_MAX_EPISODES_PER_LINE = 80;

interface LatestCachePayload {
  savedAt: number;
  signature: string;
  data: VideoDetail[];
}

interface MultiLineCacheItem {
  data: VideoDetail;
  expiresAt: number;
}

interface SearchCacheEntry {
  savedAt: number;
  signature: string;
  items: VideoDetail[];
}

export interface VideoSearchResult {
  keyword: string;
  page: number;
  items: VideoDetail[];
  totalSources: number;
  succeededSources: number;
  failedSources: number;
  timedOutSources: number;
  /** 当前结果是否来自本地搜索缓存 */
  fromCache: boolean;
  /** 已有部分源成功、部分源失败，结果可能不完整 */
  partial: boolean;
  /** 所有启用的视频源均请求失败（例如断网 / 采集站不可达） */
  networkError: boolean;
  errorMessage?: string;
}

export interface SearchVideosOptions {
  /** 每个新完成的源返回一段渐进结果，便于弱网时先展示已到达的内容 */
  onPartial?: (progress: VideoSearchResult) => void;
  /** 跳过本地搜索缓存，强制重新请求全网源 */
  forceRefresh?: boolean;
  sourceTimeoutMs?: number;
  retryTimeoutMs?: number;
}

interface SourceAttemptResult {
  ok: boolean;
  timedOut: boolean;
  items: VideoDetail[];
  error?: string;
}

export interface RemoteSuggestionItem {
  title: string;
  type: string;
}

export interface RemoteSuggestionOptions {
  onPartial?: (items: RemoteSuggestionItem[]) => void;
  timeoutMs?: number;
  limit?: number;
}

export interface HotSearchItem {
  keyword: string;
  badge: string;
}

export interface HotSearchOptions {
  onPartial?: (items: HotSearchItem[]) => void;
  forceRefresh?: boolean;
  timeoutMs?: number;
  limit?: number;
}

interface HotSearchCachePayload {
  savedAt: number;
  signature: string;
  items: HotSearchItem[];
}

const HOT_SEARCH_CACHE_KEY = 'NEXUS_HOT_SEARCH_CACHE_V1';
const HOT_SEARCH_CACHE_TTL = 10 * 60 * 1000; // 10 分钟

interface RemoteSuggestionCacheEntry {
  savedAt: number;
  items: RemoteSuggestionItem[];
}

const SUGGESTION_CACHE_TTL = 2 * 60 * 1000;
const SUGGESTION_CACHE_MAX_ENTRIES = 80;

/**
 * pc_player 核心服务类 (动态读取用户配置的视频源服务)
 */
export class VideoService {
  private static latestCache: LatestCachePayload | null = null;
  private static multiLineCache = new Map<string, MultiLineCacheItem>();
  private static multiLineInflight = new Map<string, Promise<VideoDetail>>();
  private static searchCache = new Map<string, SearchCacheEntry>();
  private static searchCacheLoaded = false;
  private static remoteSuggestionCache = new Map<string, RemoteSuggestionCacheEntry>();
  private static hotSearchCache: HotSearchCachePayload | null = null;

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
      // 并发请求所有源，使用最快返回的非空结果，降低首屏等待；
      // 每个源独立超时，避免慢源无限挂起，弱网下也不会瞬间误判为空。
      const tasks = activeSources.map(async source => {
        const attempt = await this.attemptSource(
          source,
          { ac: 'detail', h: '24', pg: String(page) },
          LATEST_SOURCE_TIMEOUT
        );
        if (!attempt.ok || attempt.items.length === 0) throw new Error(attempt.error || 'empty');
        return attempt.items;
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
      // 网络异常 / 所有源均失败时，回退到过期的本地缓存，避免已加载内容被清空
      if (deduped.length === 0 && page === 1) {
        return this.getCachedLatestUpdates(true);
      }
      return deduped;
    } catch (err) {
      console.error('[Web视频源] 获取最近更新失败:', err);
      return page === 1 ? this.getCachedLatestUpdates(true) : [];
    }
  }

  /**
   * 同步读取最近更新缓存，用于首屏秒开（stale-while-revalidate）。
   * @param allowStale 网络失败时允许返回已过期缓存
   */
  static getCachedLatestUpdates(allowStale: boolean = false): VideoDetail[] {
    const signature = this.getSourcesSignature();
    const isFresh = (payload: LatestCachePayload | null): payload is LatestCachePayload =>
      Boolean(
        payload &&
        payload.signature === signature &&
        Array.isArray(payload.data) &&
        payload.data.length > 0 &&
        (allowStale || Date.now() - payload.savedAt < LATEST_CACHE_TTL)
      );

    if (isFresh(this.latestCache)) {
      return this.latestCache.data;
    }

    if (typeof localStorage === 'undefined') return [];

    try {
      const raw = localStorage.getItem(LATEST_CACHE_KEY);
      if (!raw) return [];
      const parsed: LatestCachePayload = JSON.parse(raw);
      if (isFresh(parsed)) {
        this.latestCache = parsed;
        return parsed.data;
      }
    } catch (e) {
      console.warn('[Web视频源] 读取首屏缓存失败:', e);
    }
    return [];
  }

  /**
   * 2. 搜索视频功能接口 (兼容旧调用方，仅返回结果列表)
   */
  static async searchVideos(keyword: string, page: number = 1): Promise<VideoDetail[]> {
    const result = await this.searchVideosDetailed(keyword, page);
    return result.items;
  }

  /**
   * 2.1 增强版全网并发搜索：
   * - 区分「源请求成功但无结果」与「网络/超时失败」，不再把断网误报成搜索为空
   * - 每个源独立超时，已返回的源先通过 onPartial 渐进展示
   * - 失败源自动重试一次；全部失败时回退上次成功搜索缓存
   * - 每次成功搜索写入本地缓存，弱网/断网时仍可展示最近结果
   */
  static async searchVideosDetailed(
    keyword: string,
    page: number = 1,
    options: SearchVideosOptions = {}
  ): Promise<VideoSearchResult> {
    const query = keyword.trim();
    if (!query) {
      const items = await this.getLatestUpdates(page);
      return {
        keyword: '',
        page,
        items,
        totalSources: SettingsService.getActiveSources().length,
        succeededSources: items.length > 0 ? 1 : 0,
        failedSources: 0,
        timedOutSources: 0,
        fromCache: false,
        partial: false,
        networkError: false,
      };
    }

    const activeSources = SettingsService.getActiveSources();
    const signature = this.getSourcesSignature();
    const timeoutMs = options.sourceTimeoutMs ?? SEARCH_SOURCE_TIMEOUT;
    const retryTimeoutMs = options.retryTimeoutMs ?? SEARCH_SOURCE_RETRY_TIMEOUT;

    if (activeSources.length === 0) {
      return {
        keyword: query,
        page,
        items: [],
        totalSources: 0,
        succeededSources: 0,
        failedSources: 0,
        timedOutSources: 0,
        fromCache: false,
        partial: false,
        networkError: false,
        errorMessage: '未配置可用的视频源，请先在设置中启用视频源',
      };
    }

    const params = { ac: 'detail', wd: query, pg: String(page) };
    const sourceLists = new Map<string, VideoDetail[]>();
    const failedSources = new Set<string>();
    const timedOutSources = new Set<string>();
    const allSucceeded = new Set<string>();
    let partialEmittedCount = -1;

    const buildResult = (fromCache = false): VideoSearchResult => {
      const items = mergeVideoLists(...Array.from(sourceLists.values()));
      const failed = failedSources.size;
      const succeeded = allSucceeded.size;
      return {
        keyword: query,
        page,
        items,
        totalSources: activeSources.length,
        succeededSources: succeeded,
        failedSources: failed,
        timedOutSources: timedOutSources.size,
        fromCache,
        partial: succeeded > 0 && failed > 0,
        networkError: succeeded === 0 && failed > 0,
        errorMessage:
          succeeded === 0 && failed > 0
            ? timedOutSources.size > 0
              ? '连接视频源超时，请检查网络后重试'
              : '网络连接异常，无法访问视频源，请检查网络后重试'
            : undefined,
      };
    };

    const emitPartial = () => {
      if (!options.onPartial) return;
      const progress = buildResult(false);
      if (progress.items.length === partialEmittedCount) return;
      partialEmittedCount = progress.items.length;
      options.onPartial(progress);
    };

    const runSource = async (source: VideoSource, timeout: number): Promise<void> => {
      const attempt = await this.attemptSource(source, params, timeout);
      if (attempt.ok) {
        allSucceeded.add(source.id);
        failedSources.delete(source.id);
        timedOutSources.delete(source.id);
        sourceLists.set(source.id, attempt.items);
        emitPartial();
      } else {
        if (allSucceeded.has(source.id)) return;
        failedSources.add(source.id);
        if (attempt.timedOut) timedOutSources.add(source.id);
      }
    };

    // 第一轮：所有启用源并发请求
    await Promise.all(activeSources.map(source => runSource(source, timeoutMs)));

    // 失败源（弱网抖动 / 偶发超时）自动重试一次，避免瞬间返回空结果
    const retryTargets = activeSources.filter(source => failedSources.has(source.id));
    if (retryTargets.length > 0) {
      if (SEARCH_RETRY_DELAY > 0) {
        await new Promise(resolve => setTimeout(resolve, SEARCH_RETRY_DELAY));
      }
      await Promise.all(retryTargets.map(source => runSource(source, retryTimeoutMs)));
    }

    const finalResult = buildResult(false);

    if (finalResult.items.length > 0) {
      // 搜索结果已经聚合了所有源的线路，写入缓存供选片时直接复用
      finalResult.items.forEach(item => this.setMultiLineCache(item));
      if (!finalResult.networkError) {
        this.saveSearchCache(query, page, signature, finalResult.items);
      }
      return finalResult;
    }

    // 全部源失败，或部分源失败且没有任何结果：回退上次成功搜索缓存
    if (finalResult.failedSources > 0) {
      const cached = this.getCachedSearch(query, page, signature, true);
      if (cached && cached.length > 0) {
        return {
          ...finalResult,
          items: cached,
          fromCache: true,
          partial: false,
          errorMessage: finalResult.networkError
            ? '网络异常，当前展示的是上次搜索缓存结果'
            : '部分视频源请求失败，当前展示的是上次搜索缓存结果',
        };
      }
    }

    return finalResult;
  }

  /**
   * 搜索提示用片库索引：聚合最近更新、搜索结果缓存与多线路缓存的标题/类型。
   */
  static getSearchSuggestionIndex(extraVideos: VideoDetail[] = []): { title: string; type: string }[] {
    const seen = new Set<string>();
    const result: { title: string; type: string }[] = [];
    const push = (video: VideoDetail) => {
      const title = (video?.title || '').trim();
      if (!title) return;
      const key = normalizeTitle(title);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push({ title, type: video.type || '影视' });
    };

    (this.latestCache?.data || []).forEach(push);
    extraVideos.forEach(push);
    this.multiLineCache.forEach(item => push(item.data));
    this.ensureSearchCacheLoaded();
    Array.from(this.searchCache.values())
      .sort((a, b) => b.savedAt - a.savedAt)
      .forEach(entry => entry.items.forEach(push));

    return result.slice(0, 120);
  }

  /**
   * 远端实时搜索联想：使用轻量 ac=list 并发查询所有启用源，任一源返回即通过 onPartial 渐进提示。
   * 仅用于输入框下拉提示，不写入完整搜索缓存；带 2 分钟内存缓存避免重复请求。
   */
  static async getRemoteSearchSuggestions(
    keyword: string,
    options: RemoteSuggestionOptions = {}
  ): Promise<RemoteSuggestionItem[]> {
    const query = keyword.trim();
    if (!query) return [];

    const limit = Math.max(1, options.limit ?? 10);
    const cacheKey = query.toLowerCase();
    const cached = this.remoteSuggestionCache.get(cacheKey);
    if (cached && Date.now() - cached.savedAt < SUGGESTION_CACHE_TTL) {
      return cached.items.slice(0, limit);
    }

    const activeSources = SettingsService.getActiveSources();
    if (activeSources.length === 0) return [];
    const timeoutMs = options.timeoutMs ?? 3000;
    const lowerQuery = query.toLowerCase();
    const sourceItems = new Map<string, RemoteSuggestionItem[]>();

    const build = (): RemoteSuggestionItem[] => {
      const seen = new Set<string>();
      const result: RemoteSuggestionItem[] = [];
      for (const source of activeSources) {
        for (const item of sourceItems.get(source.id) || []) {
          const title = (item.title || '').trim();
          if (!title) continue;
          const key = normalizeTitle(title);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          result.push({ title, type: item.type || '影视' });
        }
      }
      // 标题以关键词开头的优先，其次更短的标题更接近用户想找的片名
      result.sort((a, b) => {
        const aStarts = a.title.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
        const bStarts = b.title.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.title.length - b.title.length;
      });
      return result.slice(0, limit);
    };

    await Promise.all(
      activeSources.map(async source => {
        const attempt = await this.attemptSource(
          source,
          { ac: 'list', wd: query, pg: '1' },
          timeoutMs
        );
        if (!attempt.ok) return;
        sourceItems.set(
          source.id,
          attempt.items.map(item => ({
            title: item.title,
            type: item.type || '影视',
          }))
        );
        options.onPartial?.(build());
      })
    );

    const result = build();
    if (result.length > 0) {
      this.remoteSuggestionCache.set(cacheKey, {
        savedAt: Date.now(),
        items: result,
      });
      if (this.remoteSuggestionCache.size > SUGGESTION_CACHE_MAX_ENTRIES) {
        const sorted = Array.from(this.remoteSuggestionCache.entries()).sort(
          (a, b) => b[1].savedAt - a[1].savedAt
        );
        sorted.slice(SUGGESTION_CACHE_MAX_ENTRIES).forEach(([oldKey]) => {
          this.remoteSuggestionCache.delete(oldKey);
        });
      }
    }
    return result;
  }

  /**
   * 同步读取热门搜索缓存（由启用视频源的最近更新接口动态生成，不再写死热门词）。
   */
  static getCachedHotSearchKeywords(allowStale: boolean = false): HotSearchItem[] {
    const signature = this.getSourcesSignature();
    const isValid = (payload: HotSearchCachePayload | null): payload is HotSearchCachePayload =>
      Boolean(
        payload &&
        payload.signature === signature &&
        Array.isArray(payload.items) &&
        payload.items.length > 0 &&
        (allowStale || Date.now() - payload.savedAt < HOT_SEARCH_CACHE_TTL)
      );

    if (isValid(this.hotSearchCache)) {
      return this.hotSearchCache.items;
    }
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(HOT_SEARCH_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as HotSearchCachePayload;
      if (isValid(parsed)) {
        this.hotSearchCache = parsed;
        return parsed.items;
      }
    } catch (e) {
      console.warn('[Web视频源] 读取热门搜索缓存失败:', e);
    }
    return [];
  }

  /**
   * 从启用视频源的最近更新接口（ac=list&h=24）动态汇总热门搜索词：
   * 多源同时出现的影片标题权重更高，附带影片类型角标；结果缓存 10 分钟。
   */
  static async getHotSearchKeywords(options: HotSearchOptions = {}): Promise<HotSearchItem[]> {
    const limit = Math.max(1, options.limit ?? 12);
    if (!options.forceRefresh) {
      const fresh = this.getCachedHotSearchKeywords(false);
      if (fresh.length > 0) return fresh.slice(0, limit);
    }

    const activeSources = SettingsService.getActiveSources();
    if (activeSources.length === 0) {
      return this.getCachedHotSearchKeywords(true).slice(0, limit);
    }

    const timeoutMs = options.timeoutMs ?? 5000;
    const sourceLists = new Map<string, VideoDetail[]>();

    const build = (): HotSearchItem[] => {
      const map = new Map<string, { keyword: string; badge: string; count: number; order: number }>();
      let order = 0;
      for (const source of activeSources) {
        for (const item of sourceLists.get(source.id) || []) {
          const keyword = (item.title || '').trim();
          if (!keyword) continue;
          const key = normalizeTitle(keyword);
          if (!key) continue;
          const existing = map.get(key);
          if (existing) {
            existing.count++;
          } else {
            map.set(key, {
              keyword,
              badge: item.type || '影视',
              count: 1,
              order: order++,
            });
          }
        }
      }
      return Array.from(map.values())
        .sort((a, b) => b.count - a.count || a.order - b.order)
        .slice(0, limit)
        .map(item => ({ keyword: item.keyword, badge: item.badge }));
    };

    await Promise.all(
      activeSources.map(async source => {
        const attempt = await this.attemptSource(
          source,
          { ac: 'list', h: '24', pg: '1' },
          timeoutMs
        );
        if (!attempt.ok) return;
        sourceLists.set(source.id, attempt.items);
        options.onPartial?.(build());
      })
    );

    let result = build();
    if (result.length === 0) {
      // 接口暂时失败时回退过期缓存，或使用最近一次接口拉取到的最近更新片名
      result = this.getCachedHotSearchKeywords(true).slice(0, limit);
    }
    if (result.length === 0) {
      const latest = this.getCachedLatestUpdates(true);
      result = latest.slice(0, limit).map(item => ({
        keyword: item.title,
        badge: item.type || '影视',
      }));
    }

    if (result.length > 0) {
      this.hotSearchCache = {
        savedAt: Date.now(),
        signature: this.getSourcesSignature(),
        items: result,
      };
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(HOT_SEARCH_CACHE_KEY, JSON.stringify(this.hotSearchCache));
        } catch (e) {}
      }
    }
    return result;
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
    this.searchCache.clear();
    this.searchCacheLoaded = false;
    this.remoteSuggestionCache.clear();
    this.hotSearchCache = null;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(LATEST_CACHE_KEY);
        localStorage.removeItem(SEARCH_CACHE_KEY);
        localStorage.removeItem(HOT_SEARCH_CACHE_KEY);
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

  private static getSearchCacheKey(query: string, page: number): string {
    return `${this.getSourcesSignature()}|${page}|${query.trim().toLowerCase()}`;
  }

  private static ensureSearchCacheLoaded(): void {
    if (this.searchCacheLoaded) return;
    this.searchCacheLoaded = true;
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(SEARCH_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      Object.entries(parsed as Record<string, SearchCacheEntry>).forEach(([key, entry]) => {
        if (
          entry &&
          typeof entry.savedAt === 'number' &&
          typeof entry.signature === 'string' &&
          Array.isArray(entry.items)
        ) {
          this.searchCache.set(key, entry);
        }
      });
    } catch (e) {
      console.warn('[Web视频源] 读取搜索缓存失败:', e);
    }
  }

  private static persistSearchCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: Record<string, SearchCacheEntry> = {};
      Array.from(this.searchCache.entries())
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, SEARCH_CACHE_MAX_ENTRIES)
        .forEach(([key, entry]) => {
          payload[key] = entry;
        });
      localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(payload));
    } catch (e) {
      // 存储配额不足：丢弃最旧的一半后重试一次
      try {
        const entries = Array.from(this.searchCache.entries()).sort(
          (a, b) => b[1].savedAt - a[1].savedAt
        );
        entries.splice(Math.max(1, Math.ceil(entries.length / 2)));
        const payload: Record<string, SearchCacheEntry> = {};
        entries.forEach(([key, entry]) => {
          payload[key] = entry;
        });
        localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(payload));
      } catch (innerErr) {
        console.warn('[Web视频源] 写入搜索缓存失败:', innerErr);
      }
    }
  }

  private static compactItemsForSearchCache(items: VideoDetail[]): VideoDetail[] {
    return items.slice(0, SEARCH_CACHE_MAX_ITEMS).map(item => ({
      ...item,
      desc: (item.desc || '').slice(0, 160),
      lines: (item.lines || []).slice(0, 4).map(line => ({
        sourceName: line.sourceName,
        episodes: (line.episodes || []).slice(0, SEARCH_CACHE_MAX_EPISODES_PER_LINE),
      })),
    }));
  }

  private static saveSearchCache(query: string, page: number, signature: string, items: VideoDetail[]): void {
    if (!signature) return;
    this.ensureSearchCacheLoaded();
    const key = this.getSearchCacheKey(query, page);
    this.searchCache.set(key, {
      savedAt: Date.now(),
      signature,
      items: this.compactItemsForSearchCache(items),
    });

    // 超过上限时移除最旧的条目
    if (this.searchCache.size > SEARCH_CACHE_MAX_ENTRIES) {
      const sorted = Array.from(this.searchCache.entries()).sort((a, b) => b[1].savedAt - a[1].savedAt);
      sorted.slice(SEARCH_CACHE_MAX_ENTRIES).forEach(([oldKey]) => this.searchCache.delete(oldKey));
    }
    this.persistSearchCache();
  }

  private static getCachedSearch(
    query: string,
    page: number,
    signature: string,
    allowStale: boolean = false
  ): VideoDetail[] | null {
    if (!signature) return null;
    this.ensureSearchCacheLoaded();
    const key = this.getSearchCacheKey(query, page);
    const entry = this.searchCache.get(key);
    if (!entry) return null;
    if (entry.signature !== signature) return null;
    if (!allowStale && Date.now() - entry.savedAt > SEARCH_CACHE_TTL) return null;
    if (!Array.isArray(entry.items) || entry.items.length === 0) return null;
    return entry.items;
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
   * 带结果状态的超时包装：明确区分超时、成功与失败，并在超时后中止底层请求。
   */
  private static withTimeoutResult<T>(
    task: Promise<T>,
    ms: number,
    controller?: AbortController
  ): Promise<{ timedOut: boolean; value?: T; error?: unknown }> {
    return new Promise(resolve => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          controller?.abort();
        } catch (e) {}
        resolve({ timedOut: true });
      }, ms);
      task.then(
        value => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ timedOut: false, value });
        },
        error => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ timedOut: false, error });
        }
      );
    });
  }

  private static async attemptSource(
    source: VideoSource,
    queryParams: Record<string, string>,
    timeoutMs: number
  ): Promise<SourceAttemptResult> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const race = await this.withTimeoutResult(
      this.requestMacCmsApiOnce(source, queryParams, controller?.signal),
      timeoutMs,
      controller
    );

    if (race.timedOut) {
      return { ok: false, timedOut: true, items: [], error: 'timeout' };
    }
    if (race.error) {
      return {
        ok: false,
        timedOut: false,
        items: [],
        error: race.error instanceof Error ? race.error.message : String(race.error),
      };
    }
    return { ok: true, timedOut: false, items: race.value || [] };
  }

  private static parseMacCmsPayload(raw: unknown): any | null {
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw === 'string') {
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start === -1 || end <= start) return null;
      return JSON.parse(raw.substring(start, end + 1));
    }
    return null;
  }

  private static mapMacCmsData(data: any): VideoDetail[] {
    if (!data || !Array.isArray(data.list)) {
      throw new Error('视频源返回数据格式异常');
    }
    return data.list.map((item: any) => this.formatNativeAppItem(item));
  }

  /**
   * 请求单个 MacCMS 源。成功返回列表（可能为空），网络/HTTP/解析异常时抛出错误，
   * 让上层能够区分「确实没有结果」和「请求失败」。
   */
  private static async requestMacCmsApiOnce(
    source: VideoSource,
    queryParams: Record<string, string>,
    signal?: AbortSignal
  ): Promise<VideoDetail[]> {
    const endpoint = source.url;
    if (!endpoint) throw new Error('视频源地址为空');
    const queryString = new URLSearchParams(queryParams).toString();
    const fullUrl = `${endpoint}?${queryString}`;

    if (Capacitor.isNativePlatform()) {
      try {
        // 使用原生 HTTP 绕过 CORS 限制
        const response = await CapacitorHttp.get({
          url: fullUrl,
          headers: { 'Accept': 'application/json' }
        });
        if (response && typeof response.status === 'number' && response.status >= 400) {
          throw new Error(`HTTP ${response.status}`);
        }
        const parsed = this.parseMacCmsPayload(response?.data);
        if (parsed) return this.mapMacCmsData(parsed);
      } catch (e) {
        if (signal?.aborted) throw e;
        console.warn('[CapacitorHttp] 原生 GET 异常，尝试 fetch 降级:', e);
      }
    }

    // 如果原生未响应或处于 Web / Electron 环境，使用标准 fetch 降级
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
      signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = await res.text();
    const parsed = this.parseMacCmsPayload(text);
    if (!parsed) {
      throw new Error('视频源返回内容无法解析');
    }
    return this.mapMacCmsData(parsed);
  }

  /**
   * HTTP 请求解析 MacCMS 格式视频源（兼容旧调用：失败返回空数组）
   */
  private static async fetchMacCmsApi(source: VideoSource, queryParams: Record<string, string>): Promise<VideoDetail[]> {
    try {
      const attempt = await this.attemptSource(source, queryParams, 12000);
      return attempt.ok ? attempt.items : [];
    } catch (err) {
      console.warn(`[Web视频源] 请求异常 (${source.url}):`, err);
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
