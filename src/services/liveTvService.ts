import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { LiveChannel } from '../types/live';
import { detectCategory } from '../utils/live';
import { BACKUP_LIVE_SOURCES, firstPlaylistUri, m3uEntryToChannel, mergeLiveChannels, parseM3U, type LiveSourceConfig } from '../utils/m3u';

const CHANNELS_CACHE_KEY = 'NEXUS_HDRIP_CHANNELS';
const STREAM_CACHE_KEY = 'NEXUS_HDRIP_STREAMS';
const PROBE_CACHE_KEY = 'NEXUS_BACKUP_STREAM_PROBE';
const CHANNELS_CACHE_TTL = 1000 * 60 * 60 * 6; // 6 小时自动更新频道列表
const PROBE_CACHE_TTL = 1000 * 60 * 60 * 2;    // 备用源可用性结果缓存 2 小时（免费流失效极快，过长会一直点到大死流）
const PROBE_TIMEOUT_MS = 6000;
const PROBE_CONCURRENCY = 10;
const HDRIP_THROTTLE_COOLDOWN_MS = 120000;     // hd.rip 频控冷却期：冷却内不打 play.php
const HDRIP_ZERO_SIG_RE = /[?&]s=0{16,}/;      // 全零假签名（IP 被频控时 play.php 仍返回 200）

interface StreamCacheItem {
  playUrl: string;
  sigTtl: number;
  expiresAt: number; // 秒级时间戳
  cachedAt: number;  // 毫秒级时间戳
}

export class LiveTvService {
  private static cachedChannels: LiveChannel[] = [];
  private static streamCache: Record<number, StreamCacheItem> = {};
  private static streamInflight = new Map<number, Promise<string>>();
  private static androidCookie: string = '';
  private static isInitialized = false;
  private static channelListeners: ((channels: LiveChannel[]) => void)[] = [];
  private static hdripThrottledUntil = 0;
  private static hdripThrottleStreak = 0;

  /** hd.rip 是否处于限流冷却期（播放器可据此提示用户稍后再试） */
  static isHdripThrottled(): boolean {
    return Date.now() < this.hdripThrottledUntil;
  }

  /**
   * 进入限流冷却。连续触发时逐次加长（2 → 4 → 8 → 10 分钟封顶）：
   * 服务端封禁未解除时反复探测没有意义，只会延长封禁；
   * 拿到有效直链时立即复位。
   */
  private static markHdripThrottled(): void {
    this.hdripThrottleStreak++;
    const ms = Math.min(HDRIP_THROTTLE_COOLDOWN_MS * 2 ** (this.hdripThrottleStreak - 1), 600000);
    this.hdripThrottledUntil = Date.now() + ms;
  }

  private static resetHdripThrottle(): void {
    this.hdripThrottleStreak = 0;
    this.hdripThrottledUntil = 0;
  }

  /** 判断 play.php 返回是否为频控假直链（全零签名） */
  private static isZeroSigUrl(url?: string): boolean {
    return Boolean(url && HDRIP_ZERO_SIG_RE.test(url));
  }

  /** 后台校验备用源后列表发生变化时通知订阅方（App.vue 刷新界面） */
  static onChannelsUpdated(listener: (channels: LiveChannel[]) => void): () => void {
    this.channelListeners.push(listener);
    return () => {
      this.channelListeners = this.channelListeners.filter(fn => fn !== listener);
    };
  }

  private static notifyChannelsUpdated(channels: LiveChannel[]): void {
    for (const fn of this.channelListeners) {
      try {
        fn(channels);
      } catch (e) {}
    }
  }

  /**
   * 初始化直播服务（每次启动自动调用）
   * 会自动握手 hd.rip 并预拉取最新频道列表与状态
   */
  static async initService(): Promise<void> {
    if (this.isInitialized) return;
    this.isInitialized = true;

    // 载入本地缓存的直链
    try {
      const savedStreams = localStorage.getItem(STREAM_CACHE_KEY);
      if (savedStreams) {
        this.streamCache = JSON.parse(savedStreams);
      }
    } catch (e) {}

    // 后台静默握手并刷新频道
    setTimeout(async () => {
      try {
        await this.handshake();
        await this.getChannels();
      } catch (err) {
        console.warn('[LiveTvService] 启动自动初始化握手异常:', err);
      }
    }, 100);
  }

  /**
   * 建立 session 握手，获取 hdrip_s 凭证
   */
  private static async handshake(): Promise<void> {
    if (typeof window !== 'undefined' && window.electronAPI?.initLiveTv) {
      await window.electronAPI.initLiveTv();
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const res = await CapacitorHttp.get({
          url: 'https://hd.rip/',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          }
        });
        if (res.headers) {
          for (const k of Object.keys(res.headers)) {
            if (k.toLowerCase() === 'set-cookie') {
              const val = res.headers[k];
              if (typeof val === 'string' && val.includes('hdrip_s=')) {
                this.androidCookie = val.split(';')[0];
              } else if (Array.isArray(val)) {
                const hit = val.find((item: string) => item.includes('hdrip_s='));
                if (hit) this.androidCookie = hit.split(';')[0];
              }
            }
          }
        }
      } catch (e) {
        console.warn('[CapacitorHttp] 握手凭证失败，尝试 WebView 拦截通道:', e);
      }
      try {
        await fetch('https://hd.rip/', { credentials: 'include' });
      } catch (e) {}
      return;
    }

    // Web 端
    try {
      const isDev = Boolean(import.meta.env.DEV);
      const url = isDev ? '/api/proxy?url=' + encodeURIComponent('https://hd.rip/') : 'https://hd.rip/';
      await fetch(url, { credentials: 'include' });
    } catch (e) {}
  }

  /**
   * 获取所有电视直播频道列表
   */
  static async getChannels(forceRefresh: boolean = false): Promise<LiveChannel[]> {
    if (!forceRefresh && this.cachedChannels.length > 0) {
      return this.cachedChannels;
    }

    // 尝试从 localStorage 读取缓存
    if (!forceRefresh) {
      try {
        const localData = localStorage.getItem(CHANNELS_CACHE_KEY);
        if (localData) {
          const parsed = JSON.parse(localData);
          if (parsed && Array.isArray(parsed.channels) && parsed.channels.length > 0) {
            if (Date.now() - (parsed.savedAt || 0) < CHANNELS_CACHE_TTL) {
              this.cachedChannels = parsed.channels.map((c: any) => ({
                ...c,
                // 备用源频道固定归入「备用源」，不参与关键词重新分类
                category: c.sourceId && c.sourceId !== 'hdrip'
                  ? '备用源'
                  : detectCategory(c.name || '', c.intro || '')
              }));
              return this.cachedChannels;
            }
          }
        }
      } catch (e) {}
    }

    // 从网络拉取最新
    let rawChannels: any[] = [];
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getLiveChannels) {
        const res = await window.electronAPI.getLiveChannels();
        if (res && res.success && Array.isArray(res.channels)) {
          rawChannels = res.channels;
        }
      } else if (Capacitor.isNativePlatform()) {
        try {
          const headers: Record<string, string> = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Referer': 'https://hd.rip/',
            'Accept': 'application/json'
          };
          if (this.androidCookie) headers['Cookie'] = this.androidCookie;

          const res = await CapacitorHttp.get({
            url: 'https://hd.rip/api/config.php',
            headers
          });

          let data = res.data;
          if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch (e) {}
          }
          if (data && Array.isArray(data.channels)) {
            rawChannels = data.channels;
          }
        } catch (e) {
          console.warn('[CapacitorHttp] 获取频道配置失败，尝试 WebView 拦截通道:', e);
        }

        // 若 CapacitorHttp 未返回结果，通过 WebView 拦截通道拉取
        if (rawChannels.length === 0) {
          try {
            const res = await fetch('https://hd.rip/api/config.php', {
              headers: { 'Accept': 'application/json' },
              credentials: 'include'
            });
            if (res.ok) {
              const json = await res.json();
              if (json && Array.isArray(json.channels)) {
                rawChannels = json.channels;
              }
            }
          } catch (e) {}
        }
      } else {
        // Web 浏览器环境
        const isDev = Boolean(import.meta.env.DEV);
        const url = isDev ? '/api/proxy?url=' + encodeURIComponent('https://hd.rip/api/config.php') : 'https://hd.rip/api/config.php';
        const res = await fetch(url, {
          headers: { 'Accept': 'application/json' },
          credentials: 'include'
        });
        if (res.ok) {
          const json = await res.json();
          if (json && Array.isArray(json.channels)) {
            rawChannels = json.channels;
          }
        }
      }
    } catch (err) {
      console.error('[LiveTvService] 拉取 hd.rip 频道列表失败:', err);
    }

    if (rawChannels.length === 0) {
      console.warn('[LiveTvService] hd.rip 主源无返回，尝试备用源...');
    }

    // hd.rip 主源频道格式化并自动分类
    const formatted: LiveChannel[] = rawChannels.map((item: any) => {
      const channel: LiveChannel = {
        id: item.id,
        name: item.name ? item.name.trim() : `频道 ${item.id}`,
        codec: item.codec || '',
        ok: item.ok ?? 1,
        logo: item.logo ? (item.logo.startsWith('http') ? item.logo : `https://hd.rip${item.logo}`) : '',
        intro: item.intro || '',
        category: detectCategory(item.name || '', item.intro || ''),
        sourceId: 'hdrip',
        sourceLabel: 'hd.rip',
      };
      return channel;
    });

    // 备用源（iptv-org / Free-TV 港澳台日韩）与主源合并：主源优先、来源可区分、同名频道互为容灾
    const backups = await this.loadBackupSources();
    const merged = mergeLiveChannels(formatted, backups);

    if (merged.length === 0) {
      // 主源与备源全部失败：降级返回本地旧缓存
      try {
        const localData = localStorage.getItem(CHANNELS_CACHE_KEY);
        if (localData) {
          const parsed = JSON.parse(localData);
          if (parsed && Array.isArray(parsed.channels)) {
            this.cachedChannels = parsed.channels;
            return this.cachedChannels;
          }
        }
      } catch (e) {}
      return [];
    }

    this.cachedChannels = merged;

    try {
      localStorage.setItem(CHANNELS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        channels: merged
      }));
    } catch (e) {}

    // 后台探测备用源直链可用性，剔除失效频道后自动通知界面刷新
    // （不阻塞列表首屏，探测走与真实播放相同的代理链路）
    void this.validateBackupChannels(merged);

    return merged;
  }

  /** 拉取全部备用 m3u 直播源（仅港澳台日韩），单源失败不影响其他源 */
  private static async loadBackupSources(): Promise<{ source: LiveSourceConfig; channels: LiveChannel[] }[]> {
    const results = await Promise.all(
      BACKUP_LIVE_SOURCES.map(async (source, sourceIdx) => {
        const channels = await this.loadM3USource(source, sourceIdx);
        if (channels.length > 0) {
          console.log(`[LiveTvService] 备用源 ${source.label} 载入 ${channels.length} 个频道`);
        }
        return { source, channels };
      })
    );
    return results.filter(r => r.channels.length > 0);
  }

  /** 拉取单个 m3u 播放列表，主地址失败自动切换镜像 CDN */
  private static async loadM3USource(source: LiveSourceConfig, sourceIdx: number): Promise<LiveChannel[]> {
    const urls = [source.url, source.mirror].filter(Boolean) as string[];
    const idBase = (sourceIdx + 1) * 100000;

    for (const url of urls) {
      try {
        const text = await this.fetchText(url);
        const entries = parseM3U(text);
        if (entries.length > 0) {
          return entries.map((entry, i) => m3uEntryToChannel(entry, source, idBase + i));
        }
      } catch (e) {
        console.warn(`[LiveTvService] 备用源 ${source.label} 拉取失败 (${url}):`, e);
      }
    }
    return [];
  }

  /**
   * 后台校验备用源频道可用性：
   * iptv-org 列表里存在大量失效/地域限制的流（实测仅约 1/5 可播），
   * 这里用与真实播放相同的链路逐一探测 m3u8 清单，剔除失效频道并写回缓存。
   */
  private static async validateBackupChannels(channels: LiveChannel[]): Promise<void> {
    const backupChannels = channels.filter(c => c.sourceId && c.sourceId !== 'hdrip' && c.playUrl);
    if (backupChannels.length === 0) return;

    const cache = this.loadProbeCache();
    const now = Date.now();
    const pending = backupChannels.filter(c => {
      const hit = cache[c.playUrl!];
      return !hit || now - hit.at > PROBE_CACHE_TTL;
    });

    await this.runWithConcurrency(pending, PROBE_CONCURRENCY, async (channel) => {
      const ok = await this.probeStreamUrl(channel.playUrl!);
      cache[channel.playUrl!] = { ok, at: Date.now() };
    });
    this.saveProbeCache(cache);

    const alive = channels.filter(c => {
      if (!c.sourceId || c.sourceId === 'hdrip') return true;
      if (!c.playUrl) return false;
      const hit = cache[c.playUrl];
      return !hit || hit.ok;
    });

    // 安全阀：本地网络异常导致备用源全灭时保留原列表，避免把可用频道误删
    const aliveBackupCount = alive.filter(c => c.sourceId && c.sourceId !== 'hdrip').length;
    if (backupChannels.length >= 3 && aliveBackupCount === 0) return;

    if (alive.length === channels.length) return;

    console.log(`[LiveTvService] 备用源校验完成：${backupChannels.length} → ${aliveBackupCount} 个可用频道`);
    this.cachedChannels = alive;
    try {
      localStorage.setItem(CHANNELS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        channels: alive
      }));
    } catch (e) {}
    this.notifyChannelsUpdated(alive);
  }

  /**
   * 运行时剔除：备用频道点开后播放失败，说明它比探测时已失效，
   * 立即标记探测缓存死亡并从列表移除，避免用户反复点到同一个死流。
   * 仅处理备用源频道；hd.rip 主源失败走重连/冷却逻辑，不在此剔除。
   */
  static async reportChannelDead(channelId: number): Promise<boolean> {
    const ch = this.cachedChannels.find(c => c.id === channelId);
    if (!ch || !ch.playUrl || !ch.sourceId || ch.sourceId === 'hdrip') return false;

    const cache = this.loadProbeCache();
    cache[ch.playUrl] = { ok: false, at: Date.now() };
    this.saveProbeCache(cache);

    const alive = this.cachedChannels.filter(c => c.id !== channelId);
    if (alive.length === this.cachedChannels.length) return false;

    this.cachedChannels = alive;
    try {
      localStorage.setItem(CHANNELS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        channels: alive
      }));
    } catch (e) {}
    this.notifyChannelsUpdated(alive);
    console.warn(`[LiveTvService] 备用频道播放失败，已从列表移除: ${ch.name}`);
    return true;
  }

  /** 限量并发执行 */
  private static async runWithConcurrency<T>(
    items: T[],
    limit: number,
    task: (item: T) => Promise<void>
  ): Promise<void> {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const item = items[cursor++];
        try {
          await task(item);
        } catch (e) {}
      }
    });
    await Promise.all(workers);
  }

  /**
   * 探测单个备用流是否真实可播：
   * 1. 拉取 master 清单
   * 2. 若是多码率清单，继续拉取第一条子清单
   * 3. 再拉取第一个分片的前 2KB（Range）
   *
   * 只检查清单会误判：部分 CDN（如 amagi）清单 200 但分片 403，
   * 真正点开仍会转圈，因此必须验证到分片。
   */
  private static async probeStreamUrl(rawUrl: string): Promise<boolean> {
    const manifest = await this.probeRequestText(rawUrl);
    if (!manifest || !manifest.includes('#EXTM3U')) return false;

    let playlistUrl = rawUrl;
    let playlistText = manifest;
    if (/#EXT-X-STREAM-INF/i.test(playlistText)) {
      const variantUrl = firstPlaylistUri(playlistText, rawUrl);
      if (!variantUrl) return false;
      const variantText = await this.probeRequestText(variantUrl);
      if (!variantText) return false;
      playlistUrl = variantUrl;
      playlistText = variantText;
    }

    if (!/#EXTINF|#EXT-X-TARGETDURATION/i.test(playlistText)) return false;

    // AES-128 加密流：key 拉不到时清单一切正常但播放必然黑屏
    const keyLine = playlistText.split(/\r?\n/).find(l => l.trim().startsWith('#EXT-X-KEY') && /METHOD=AES/i.test(l));
    if (keyLine) {
      const m = keyLine.match(/URI="([^"]+)"/);
      if (m) {
        const keyUrl = new URL(m[1], playlistUrl).toString();
        if (!(await this.probeSegment(keyUrl))) return false;
      }
    }

    const segmentUrl = firstPlaylistUri(playlistText, playlistUrl);
    if (!segmentUrl) return false;
    return this.probeSegment(segmentUrl);
  }

  /** 探测阶段读取文本资源（与真实播放使用同一代理链路） */
  private static async probeRequestText(rawUrl: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getLiveStreamProxyUrl) {
        const proxied = await window.electronAPI.getLiveStreamProxyUrl(rawUrl);
        const res = await fetch(proxied, { signal: controller.signal });
        return res.ok ? await res.text() : null;
      }

      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.get({
          url: rawUrl,
          headers: { 'Accept': '*/*' },
          connectTimeout: PROBE_TIMEOUT_MS,
          readTimeout: PROBE_TIMEOUT_MS,
        });
        return res.status >= 200 && res.status < 400 ? String(res.data ?? '') : null;
      }

      const isDev = Boolean(import.meta.env.DEV);
      const url = isDev ? '/api/proxy?url=' + encodeURIComponent(rawUrl) : rawUrl;
      const res = await fetch(url, { signal: controller.signal });
      return res.ok ? await res.text() : null;
    } catch (e) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 拉取分片首包即断开，确认 CDN 不返回 403/404（避免白转圈） */
  private static async probeSegment(rawUrl: string): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getLiveStreamProxyUrl) {
        const proxied = await window.electronAPI.getLiveStreamProxyUrl(rawUrl);
        const res = await fetch(proxied, {
          signal: controller.signal,
          headers: { Range: 'bytes=0-2047' },
        });
        return res.ok ? await this.consumeFirstChunk(res) : false;
      }

      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.get({
          url: rawUrl,
          headers: { 'Accept': '*/*', 'Range': 'bytes=0-2047' },
          connectTimeout: PROBE_TIMEOUT_MS,
          readTimeout: PROBE_TIMEOUT_MS,
        });
        return res.status >= 200 && res.status < 400;
      }

      const isDev = Boolean(import.meta.env.DEV);
      const url = isDev ? '/api/proxy?url=' + encodeURIComponent(rawUrl) : rawUrl;
      // dev 走同源代理可以带 Range；生产 Web 直连 CDN 时不带，避免触发 CORS 预检被误判为不可用
      const init: RequestInit = { signal: controller.signal };
      if (isDev) init.headers = { Range: 'bytes=0-2047' };
      const res = await fetch(url, init);
      return res.ok ? await this.consumeFirstChunk(res) : false;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 读取首个数据块后立即取消，避免把整个分片下载完 */
  private static async consumeFirstChunk(res: Response): Promise<boolean> {
    const reader = res.body?.getReader();
    if (!reader) return true;
    try {
      const { value } = await reader.read();
      return Boolean(value && value.byteLength > 0);
    } finally {
      try { await reader.cancel(); } catch (e) {}
    }
  }

  private static loadProbeCache(): Record<string, { ok: boolean; at: number }> {
    try {
      const raw = localStorage.getItem(PROBE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) {}
    return {};
  }

  private static saveProbeCache(cache: Record<string, { ok: boolean; at: number }>): void {
    try {
      const now = Date.now();
      const kept: Record<string, { ok: boolean; at: number }> = {};
      for (const [url, item] of Object.entries(cache)) {
        if (item && now - item.at <= PROBE_CACHE_TTL * 2) kept[url] = item;
      }
      localStorage.setItem(PROBE_CACHE_KEY, JSON.stringify(kept));
    } catch (e) {}
  }

  /** 按运行环境拉取纯文本资源（GitHub Pages 自带 CORS，原生端走 CapacitorHttp） */
  private static async fetchText(url: string, timeoutMs: number = 12000): Promise<string> {
    if (Capacitor.isNativePlatform()) {
      const res = await CapacitorHttp.get({ url, headers: { 'Accept': '*/*' }, connectTimeout: timeoutMs });
      if (typeof res.data === 'string') return res.data;
      return String(res.data ?? '');
    }

    const isDev = Boolean(import.meta.env.DEV);
    const fetchUrl = (isDev && !url.includes('127.0.0.1') && !url.includes('localhost:'))
      ? '/api/proxy?url=' + encodeURIComponent(url)
      : url;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(fetchUrl, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 获取指定频道的直链
   * 自动判断过期时间 & 支持强制刷新，并对并发请求去重
   */
  static async getStreamUrl(channelId: number, forceRefresh: boolean = false): Promise<string> {
    const existing = this.streamInflight.get(channelId);
    if (existing && !forceRefresh) return existing;

    let task: Promise<string>;
    task = this.resolveStreamUrl(channelId, forceRefresh).finally(() => {
      if (this.streamInflight.get(channelId) === task) {
        this.streamInflight.delete(channelId);
      }
    });
    this.streamInflight.set(channelId, task);
    return task;
  }

  /**
   * 把真实直链转换为 Electron 本地代理地址（仅桌面端）。
   * 缓存中永远保存真实直链，代理端口每次启动都会变化。
   */
  private static async proxyIfNeeded(rawUrl: string): Promise<string> {
    if (!rawUrl) return rawUrl;
    if (rawUrl.includes('127.0.0.1:') || rawUrl.includes('localhost:')) return rawUrl;

    if (
      typeof window !== 'undefined' &&
      window.electronAPI?.getLiveStreamProxyUrl &&
      /^https?:/i.test(rawUrl)
    ) {
      try {
        return await window.electronAPI.getLiveStreamProxyUrl(rawUrl);
      } catch (e) {}
    }
    return rawUrl;
  }

  private static async resolveStreamUrl(channelId: number, forceRefresh: boolean): Promise<string> {
    const nowSec = Math.floor(Date.now() / 1000);
    const cached = this.streamCache[channelId];
    const isLocalProxyUrl = (url?: string) =>
      Boolean(url && (url.includes('127.0.0.1:') || url.includes('localhost:')));

    // 备用 m3u 源频道：直链固定，无需 hd.rip 握手，直接（代理后）返回
    const channel = this.cachedChannels.find(c => c.id === channelId);
    if (channel && channel.sourceId && channel.sourceId !== 'hdrip') {
      if (!channel.playUrl) {
        throw new Error(`频道 [${channel.name}] 备用源缺少直链`);
      }
      return this.proxyIfNeeded(channel.playUrl);
    }

    // 如果未过期（剩余时效 > 60 秒）且未要求强制刷新，直接返回缓存直链秒开
    if (!forceRefresh && cached && cached.playUrl && cached.expiresAt && nowSec < (cached.expiresAt - 60)) {
      if (isLocalProxyUrl(cached.playUrl)) {
        // 兼容旧版本缓存：旧缓存保存了随机端口的本地代理地址，重启后必然失效
        delete this.streamCache[channelId];
      } else {
        return this.proxyIfNeeded(cached.playUrl);
      }
    }

    // hd.rip 限流冷却期：完全不发 play.php 请求（重试只会延长封禁），
    // 走下面的旧直链 / 备用源容灾
    const hdripSkipNetwork = this.isHdripThrottled();

    let playData: any = null;

    try {
      if (hdripSkipNetwork) {
        // 冷却期内跳过一切 hd.rip 请求
      } else if (typeof window !== 'undefined' && window.electronAPI?.getLiveStream) {
        const res = await window.electronAPI.getLiveStream(channelId);
        if (res && res.success && res.data && res.data.url) {
          playData = res.data;
        } else {
          // 主进程已判定限流 → 本地同步冷却，不再二次请求
          if (res && res.throttled) {
            this.markHdripThrottled();
          } else {
            // 如果主进程 IPC 返回失败，renderer 本地二次尝试 fetch 直连兜底
            try {
              const fRes = await fetch(`https://hd.rip/api/play.php?id=${channelId}`, {
                headers: { 'Accept': 'application/json' },
                credentials: 'include'
              });
              if (fRes.ok) {
                const j = await fRes.json();
                if (j && j.url) playData = j;
              }
            } catch (e) {}
          }
        }
      } else if (Capacitor.isNativePlatform()) {
        const headers: Record<string, string> = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Referer': 'https://hd.rip/',
          'Accept': 'application/json'
        };
        if (this.androidCookie) headers['Cookie'] = this.androidCookie;

        let res = await CapacitorHttp.get({
          url: `https://hd.rip/api/play.php?id=${channelId}`,
          headers
        });

        let data = res.data;
        if (typeof data === 'string') {
          try { data = JSON.parse(data); } catch (e) {}
        }

        if (res.status === 429 || data && data.error === 'too_many_requests' || this.isZeroSigUrl(data && data.url)) {
          // 触发频控：进入冷却，不再重试
          this.markHdripThrottled();
          data = null;
        } else if (res.status === 403 || res.status === 404 || !data || !data.url || data.error === 'no_session') {
          // 重新握手获取 cookie 并重试
          await this.handshake();
          if (this.androidCookie) headers['Cookie'] = this.androidCookie;
          res = await CapacitorHttp.get({
            url: `https://hd.rip/api/play.php?id=${channelId}`,
            headers
          });
          data = res.data;
          if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch (e) {}
          }
        }

        playData = data;

        // 若 CapacitorHttp 未返回有效 URL，通过 WebView 拦截通道拉取
        if (!playData || !playData.url) {
          try {
            const fRes = await fetch(`https://hd.rip/api/play.php?id=${channelId}`, {
              headers: { 'Accept': 'application/json' },
              credentials: 'include'
            });
            if (fRes.ok) {
              playData = await fRes.json();
            }
          } catch (e) {}
        }
      } else {
        // Web 浏览器环境
        const isDev = Boolean(import.meta.env.DEV);
        const targetUrl = `https://hd.rip/api/play.php?id=${channelId}`;
        const url = isDev ? '/api/proxy?url=' + encodeURIComponent(targetUrl) : targetUrl;
        const res = await fetch(url, {
          headers: { 'Accept': 'application/json' },
          credentials: 'include'
        });
        if (res.ok) {
          const j = await res.json();
          if (j && j.error === 'too_many_requests' || this.isZeroSigUrl(j && j.url)) {
            this.markHdripThrottled();
          } else {
            playData = j;
          }
        }
      }
    } catch (err) {
      console.error(`[LiveTvService] 抓取频道 ${channelId} 直链失败:`, err);
    }

    if (playData && playData.url && this.isZeroSigUrl(playData.rawUrl || playData.url)) {
      // 双保险：主进程漏判时在渲染层兜底识别全零假签名
      console.warn('[LiveTvService] hd.rip 返回全零假签名（IP 被限流），进入冷却');
      this.markHdripThrottled();
      playData = null;
    }

    if (playData && playData.url) {
      const rawUrl: string = playData.url;
      const refUrl = playData.rawUrl || rawUrl;
      // 拿到有效直链说明封禁已解除，复位限流退避
      this.resetHdripThrottle();
      // 解析签名过期时间戳 &e=...
      let expiresAt = nowSec + (playData.sig_ttl || 86400);
      const match = refUrl.match(/[?&]e=(\d+)/);
      if (match && match[1]) {
        expiresAt = parseInt(match[1], 10);
      }

      // 只缓存真实直链，代理地址在返回时实时生成
      this.streamCache[channelId] = {
        playUrl: rawUrl,
        sigTtl: playData.sig_ttl || 86400,
        expiresAt,
        cachedAt: Date.now()
      };

      try {
        localStorage.setItem(STREAM_CACHE_KEY, JSON.stringify(this.streamCache));
      } catch (e) {}

      return this.proxyIfNeeded(rawUrl);
    }

    // 若获取失败但有旧的可用直链，作为兜底返回（限流冷却中的强制刷新除外——旧直链必然已被封禁）
    if (cached && cached.playUrl && !isLocalProxyUrl(cached.playUrl) && !hdripSkipNetwork) {
      return this.proxyIfNeeded(cached.playUrl);
    }

    // hd.rip 主源直链获取失败 → 依次尝试备用源同名频道的直链容灾
    if (channel && channel.backupUrls && channel.backupUrls.length > 0) {
      for (const backupUrl of channel.backupUrls) {
        if (isLocalProxyUrl(backupUrl)) continue;
        try {
          console.warn(`[LiveTvService] 主源直链失败，切换备用源: ${channel.name}`);
          return await this.proxyIfNeeded(backupUrl);
        } catch (e) {}
      }
    }

    if (this.isHdripThrottled()) {
      throw new Error('hd.rip 直播源限流冷却中（约 2 分钟），请稍后重试，或先播放「备用源」分类的频道');
    }

    throw new Error(`无法获取频道 [${channelId}] 直链，请检查网络或稍后重试`);
  }

  /**
   * 强制刷新直链（直链过期或播放失败时调用）
   */
  static async refreshStreamUrl(channelId: number): Promise<string> {
    delete this.streamCache[channelId];
    return this.getStreamUrl(channelId, true);
  }
}
