import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { LiveChannel, LiveCategory } from '../types/live';
import { detectCategory, mapHkTwSupplementCategory, normalizeLiveChannelKey, rankLiveStreamUrls } from '../utils/live';
import { isDummyLiveStreamUrl, isValidHttpUrl, isValidStreamUrl, parseM3U, type M3UEntry } from '../utils/m3u';
import { DEFAULT_LIVE_SUPPLEMENT_URLS, SettingsService } from './settingsService';

const M3U_CACHE_KEY_PREFIX = 'NEXUS_M3U_CHANNELS_';
const CHANNELS_CACHE_TTL = 1000 * 60 * 60 * 6; // 6 小时自动更新频道列表
const M3U_FETCH_TIMEOUT_MS = 20000;
const M3U_SOURCE_ID = 'm3u';
const FALLBACK_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export const LIVE_SOURCE_UNCONFIGURED_MESSAGE = '尚未配置直播源，请前往设置填写 M3U 播放列表地址';

export type LiveTvErrorCode = 'unconfigured' | 'invalid' | 'network' | 'not_found' | 'unknown';

export class LiveTvError extends Error {
  code: LiveTvErrorCode;

  constructor(message: string, code: LiveTvErrorCode = 'unknown') {
    super(message);
    this.name = 'LiveTvError';
    this.code = code;
  }
}

/**
 * 电视直播服务：
 * 直播频道完全由用户在设置中填写的 M3U 播放列表地址提供。
 * 未配置直播源时不请求任何默认上游，直接返回空频道列表并展示配置引导。
 */
export class LiveTvService {
  private static cachedChannels: LiveChannel[] = [];
  private static cachedChannelsSource = '';
  private static streamInflight = new Map<number, Promise<string>>();
  private static channelsInflight: Promise<LiveChannel[]> | null = null;
  private static channelsInflightSource = '';
  private static isInitialized = false;
  private static lastError = '';

  /** 是否配置了有效的 M3U 直播源地址 */
  static isCustomSourceConfigured(): boolean {
    return Boolean(this.getConfiguredM3uUrl());
  }

  /** 清除直播频道内存缓存（切换直播源后调用，避免短暂显示旧源频道） */
  static clearChannelsCache(): void {
    this.cachedChannels = [];
    this.cachedChannelsSource = '';
    this.channelsInflight = null;
    this.channelsInflightSource = '';
    this.streamInflight.clear();
    this.lastError = '';
  }

  /** 最近一次直播源加载/播放失败的明确原因 */
  static getLastError(): string {
    return this.lastError;
  }

  /**
   * 初始化直播服务：
   * 仅当用户已配置 M3U 地址时才在后台预拉取频道列表；未配置时保持空状态。
   */
  static async initService(): Promise<void> {
    if (this.isInitialized) return;
    this.isInitialized = true;

    if (!this.getConfiguredM3uUrl()) return;

    setTimeout(async () => {
      try {
        await this.getChannels();
      } catch (err) {
        console.warn('[LiveTvService] 启动自动加载直播源异常:', err);
      }
    }, 100);
  }

  private static getConfiguredM3uUrl(): string {
    const url = SettingsService.getLiveSourceUrl();
    return url && isValidHttpUrl(url) ? url : '';
  }

  private static sourceKey(m3uUrl: string): string {
    return `${M3U_SOURCE_ID}:${m3uUrl}`;
  }

  private static hashString(value: string): number {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  private static m3uCacheKey(m3uUrl: string): string {
    const extra = SettingsService.isUsingDefaultLiveSource()
      ? DEFAULT_LIVE_SUPPLEMENT_URLS.join('|')
      : '';
    return `${M3U_CACHE_KEY_PREFIX}${this.hashString(`${m3uUrl}|${extra}|rank-v5`)}`;
  }

  private static readM3uCachedChannels(m3uUrl: string, ignoreTtl: boolean): LiveChannel[] {
    try {
      const localData = localStorage.getItem(this.m3uCacheKey(m3uUrl));
      if (!localData) return [];
      const parsed = JSON.parse(localData);
      if (!parsed || parsed.sourceUrl !== m3uUrl || !Array.isArray(parsed.channels)) return [];
      if (!ignoreTtl && Date.now() - (parsed.savedAt || 0) >= CHANNELS_CACHE_TTL) return [];
      return parsed.channels
        .filter((item: any) =>
          item &&
          typeof item.id === 'number' &&
          typeof item.name === 'string' &&
          typeof item.playUrl === 'string' &&
          isValidStreamUrl(item.playUrl) &&
          !isDummyLiveStreamUrl(item.playUrl)
        )
        .map((item: any): LiveChannel => ({
          id: item.id,
          name: item.name,
          logo: typeof item.logo === 'string' ? item.logo : '',
          intro: typeof item.intro === 'string' ? item.intro : '',
          category: typeof item.category === 'string' && item.category ? item.category : detectCategory(item.name, item.intro || ''),
          playUrl: item.playUrl,
          backupUrls: Array.isArray(item.backupUrls)
            ? item.backupUrls.filter((url: unknown) => typeof url === 'string' && isValidStreamUrl(url) && !isDummyLiveStreamUrl(url))
            : undefined,
          isP2p: Boolean(item.isP2p) || undefined,
          sourceId: M3U_SOURCE_ID,
          sourceLabel: item.sourceLabel || 'M3U',
        }));
    } catch (e) {
      return [];
    }
  }

  /**
   * 获取所有电视直播频道列表：
   * - 未配置直播源：不发起任何网络请求，返回空数组
   * - 已配置 M3U 地址：拉取并解析该 M3U 播放列表
   */
  static async getChannels(forceRefresh: boolean = false): Promise<LiveChannel[]> {
    const m3uUrl = this.getConfiguredM3uUrl();
    if (!m3uUrl) {
      this.cachedChannels = [];
      this.cachedChannelsSource = '';
      this.channelsInflight = null;
      this.channelsInflightSource = '';
      this.lastError = '';
      return [];
    }

    const key = this.sourceKey(m3uUrl);

    if (!forceRefresh && this.cachedChannels.length > 0 && this.cachedChannelsSource === key) {
      return this.cachedChannels;
    }

    // 尝试从 localStorage 读取当前直播源的缓存
    if (!forceRefresh) {
      const localData = this.readM3uCachedChannels(m3uUrl, false);
      if (localData.length > 0) {
        this.cachedChannels = localData;
        this.cachedChannelsSource = key;
        return localData;
      }
      if (this.channelsInflight && this.channelsInflightSource === key) return this.channelsInflight;
    }

    let task: Promise<LiveChannel[]>;
    const fetchTask = this.fetchM3uChannels(m3uUrl);
    task = fetchTask.finally(() => {
      if (this.channelsInflight === task) {
        this.channelsInflight = null;
        this.channelsInflightSource = '';
      }
    });
    this.channelsInflight = task;
    this.channelsInflightSource = key;
    return task;
  }

  private static async fetchM3uText(url: string): Promise<string> {
    if (!isValidHttpUrl(url)) {
      throw new LiveTvError('直播源地址无效，请输入以 http:// 或 https:// 开头的 M3U 链接', 'invalid');
    }

    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({
        url,
        headers: {
          'User-Agent': FALLBACK_USER_AGENT,
          'Accept': '*/*, application/x-mpegURL, text/plain',
        },
        connectTimeout: M3U_FETCH_TIMEOUT_MS,
        readTimeout: M3U_FETCH_TIMEOUT_MS,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`直播源加载失败 (HTTP ${res.status})`);
      }
      if (typeof res.data === 'string') return res.data;
      if (res.data == null) return '';
      return String(res.data);
    }

    const isDev = Boolean(import.meta.env.DEV);
    const isLocalUrl = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(url);
    const requestUrl = isDev && !isLocalUrl ? '/api/proxy?url=' + encodeURIComponent(url) : url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), M3U_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(requestUrl, {
        headers: { 'Accept': '*/*, application/x-mpegURL, text/plain' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`直播源加载失败 (HTTP ${res.status})`);
      return await res.text();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error('直播源加载超时，请检查网络或稍后重试');
      }
      throw new Error(err?.message || '直播源加载失败');
    } finally {
      clearTimeout(timer);
    }
  }

  private static stableChannelId(m3uUrl: string, name: string, category: string): number {
    return 2_000_000_000_000 + this.hashString(`${this.sourceKey(m3uUrl)}|${normalizeLiveChannelKey(name)}|${category}`);
  }

  private static m3uEntriesToChannels(entries: M3UEntry[], m3uUrl: string): LiveChannel[] {
    let host = 'M3U';
    try {
      host = new URL(m3uUrl).hostname || 'M3U';
    } catch (e) {}

    const merged = new Map<string, LiveChannel>();
    for (const entry of entries) {
      if (!entry.url || isDummyLiveStreamUrl(entry.url)) continue;
      const rawGroup = (entry.group || '').replace(/\s+/g, ' ').trim();
      const group = rawGroup === '全部' || rawGroup === '⭐ 常看'
        ? `${rawGroup}分组`
        : rawGroup.slice(0, 40);
      const category: LiveCategory = group || detectCategory(entry.name, '');
      const key = `${normalizeLiveChannelKey(entry.name)}|${category}`;
      const existing = merged.get(key);
      if (existing) {
        const ranked = rankLiveStreamUrls([existing.playUrl, ...(existing.backupUrls || []), entry.url]);
        existing.playUrl = ranked[0] || existing.playUrl;
        existing.backupUrls = ranked.length > 1 ? ranked.slice(1) : undefined;
        if (!existing.logo && entry.logo) {
          try {
            const resolvedLogo = new URL(entry.logo, m3uUrl).toString();
            if (/^https?:\/\//i.test(resolvedLogo)) existing.logo = resolvedLogo;
          } catch (e) {}
        }
        continue;
      }

      let logo = '';
      if (entry.logo) {
        try {
          const resolvedLogo = new URL(entry.logo, m3uUrl).toString();
          if (/^https?:\/\//i.test(resolvedLogo)) logo = resolvedLogo;
        } catch (e) {}
      }
      merged.set(key, {
        id: this.stableChannelId(m3uUrl, entry.name, category),
        name: entry.name,
        logo,
        intro: `自定义直播源 · ${group ? `${group} · ` : ''}${host}${entry.isP2p ? ' · P2P' : ''}`,
        category,
        playUrl: entry.url,
        isP2p: entry.isP2p,
        sourceId: M3U_SOURCE_ID,
        sourceLabel: host,
      });
    }
    return [...merged.values()];
  }

  private static mergeSupplementChannels(primary: LiveChannel[], extra: LiveChannel[], m3uUrl: string): LiveChannel[] {
    const merged: LiveChannel[] = primary.map(channel => ({
      ...channel,
      backupUrls: channel.backupUrls ? [...channel.backupUrls] : undefined,
    }));
    const indexByKey = new Map<string, number>();
    merged.forEach((channel, index) => {
      indexByKey.set(normalizeLiveChannelKey(channel.name), index);
    });

    for (const channel of extra) {
      const mapped = mapHkTwSupplementCategory(channel.category, channel.name);
      if (!mapped) continue;
      const key = normalizeLiveChannelKey(channel.name);
      const existingIdx = indexByKey.get(key);
      const urls = [channel.playUrl, ...(channel.backupUrls || [])].filter((url): url is string => Boolean(url));
      if (existingIdx != null) {
        const existing = merged[existingIdx];
        const ranked = rankLiveStreamUrls([existing.playUrl, ...(existing.backupUrls || []), ...urls]);
        existing.playUrl = ranked[0] || existing.playUrl;
        existing.backupUrls = ranked.length > 1 ? ranked.slice(1) : undefined;
        if (!existing.logo && channel.logo) existing.logo = channel.logo;
        continue;
      }
      const ranked = rankLiveStreamUrls(urls);
      const next: LiveChannel = {
        ...channel,
        playUrl: ranked[0] || channel.playUrl,
        backupUrls: ranked.length > 1 ? ranked.slice(1) : undefined,
        id: this.stableChannelId(m3uUrl, channel.name, mapped),
        category: mapped,
        intro: `港澳台补充源 · ${mapped} · ${channel.sourceLabel || 'M3U'}`,
      };
      indexByKey.set(key, merged.length);
      merged.push(next);
    }
    return merged;
  }

  private static async fetchSupplementChannels(primaryUrl: string): Promise<LiveChannel[]> {
    if (!SettingsService.isUsingDefaultLiveSource()) return [];
    const extras: LiveChannel[] = [];
    await Promise.all(DEFAULT_LIVE_SUPPLEMENT_URLS.map(async (url) => {
      if (!url || url === primaryUrl) return;
      try {
        const text = await this.fetchM3uText(url);
        extras.push(...this.m3uEntriesToChannels(parseM3U(text, url), url));
      } catch (err) {
        console.warn('[LiveTvService] 港澳台补充源加载失败:', url, err);
      }
    }));
    return extras;
  }

  private static async fetchM3uChannels(m3uUrl: string): Promise<LiveChannel[]> {
    this.lastError = '';
    try {
      const text = await this.fetchM3uText(m3uUrl);
      const entries = parseM3U(text, m3uUrl);
      if (entries.length === 0) {
        throw new Error('直播源未包含可播放的 M3U 频道，请检查地址是否正确');
      }
      const primary = this.m3uEntriesToChannels(entries, m3uUrl);
      const supplements = await this.fetchSupplementChannels(m3uUrl);
      const channels = supplements.length > 0
        ? this.mergeSupplementChannels(primary, supplements, m3uUrl)
        : primary;
      this.cachedChannels = channels;
      this.cachedChannelsSource = this.sourceKey(m3uUrl);
      try {
        localStorage.setItem(this.m3uCacheKey(m3uUrl), JSON.stringify({
          sourceUrl: m3uUrl,
          savedAt: Date.now(),
          channels,
        }));
      } catch (e) {}
      return channels;
    } catch (err: any) {
      const message = err?.message || '加载自定义直播源失败';
      this.lastError = message;
      const stale = this.readM3uCachedChannels(m3uUrl, true);
      if (stale.length > 0) {
        console.warn('[LiveTvService] 自定义直播源刷新失败，暂用旧缓存:', message);
        this.cachedChannels = stale;
        this.cachedChannelsSource = this.sourceKey(m3uUrl);
        return stale;
      }
      throw new LiveTvError(message, 'network');
    }
  }

  /**
   * 把真实流地址转换为 Electron 本地代理地址（仅桌面端）。
   * M3U 频道播放地址固定，无需动态签名与 play.php 解析。
   */
  private static async proxyIfNeeded(rawUrl: string): Promise<string> {
    if (!rawUrl) return rawUrl;
    if (rawUrl.includes('127.0.0.1:') || rawUrl.includes('localhost:')) return rawUrl;

    if (
      typeof window !== 'undefined' &&
      window.electronAPI &&
      /^https?:/i.test(rawUrl)
    ) {
      try {
        const proxyFn = window.electronAPI.getStreamProxyUrl;
        if (proxyFn) return await proxyFn(rawUrl);
      } catch (e) {}
    }
    return rawUrl;
  }

  /**
   * 获取指定频道的播放地址（M3U 频道直接返回其固定流地址，桌面端走本地代理）
   * 支持并发请求去重；forceRefresh 用于播放器刷新时强制重新解析。
   */
  static async getStreamUrl(
    channelId: number,
    forceRefresh: boolean = false,
    channel?: LiveChannel
  ): Promise<string> {
    const existing = this.streamInflight.get(channelId);
    if (existing && !forceRefresh) return existing;

    let task: Promise<string>;
    task = this.resolveStreamUrl(channelId, channel).finally(() => {
      if (this.streamInflight.get(channelId) === task) {
        this.streamInflight.delete(channelId);
      }
    });
    this.streamInflight.set(channelId, task);
    return task;
  }

  private static findChannel(channelId: number, channel?: LiveChannel): LiveChannel | null {
    if (channel && channel.id === channelId) return channel;
    const cached = this.cachedChannels.find(item => item.id === channelId);
    if (cached) return cached;
    const m3uUrl = this.getConfiguredM3uUrl();
    if (!m3uUrl) return null;
    return this.readM3uCachedChannels(m3uUrl, true).find(item => item.id === channelId) || null;
  }

  private static async resolveStreamUrl(
    channelId: number,
    channelOverride?: LiveChannel
  ): Promise<string> {
    const m3uUrl = this.getConfiguredM3uUrl();
    if (!m3uUrl) {
      this.lastError = LIVE_SOURCE_UNCONFIGURED_MESSAGE;
      throw new LiveTvError(LIVE_SOURCE_UNCONFIGURED_MESSAGE, 'unconfigured');
    }

    const foundChannel = this.findChannel(channelId, channelOverride);
    if (!foundChannel) {
      const msg = `未找到频道 [${channelId}]，请刷新直播源后重试`;
      this.lastError = msg;
      throw new LiveTvError(msg, 'not_found');
    }
    if (!foundChannel.playUrl) {
      const msg = `频道 [${foundChannel.name}] 缺少播放地址`;
      this.lastError = msg;
      throw new LiveTvError(msg, 'invalid');
    }
    this.lastError = '';
    return this.proxyIfNeeded(foundChannel.playUrl);
  }

  /** 当前频道可尝试的全部直链：主线路 + 备用线路 */
  static getChannelPlayUrls(channel: LiveChannel | null | undefined): string[] {
    if (!channel) return [];
    const urls = rankLiveStreamUrls([channel.playUrl, ...(channel.backupUrls || [])])
      .filter(url => url && isValidStreamUrl(url) && !isDummyLiveStreamUrl(url));
    return urls;
  }

  /**
   * 强制刷新频道播放地址（M3U 源直播地址固定，这里重新走代理生成并返回）
   */
  static async refreshStreamUrl(channelId: number, channel?: LiveChannel): Promise<string> {
    return this.getStreamUrl(channelId, true, channel);
  }
}
