import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { LiveChannel } from '../types/live';
import { detectCategory } from '../utils/live';

const CHANNELS_CACHE_KEY = 'NEXUS_HDRIP_CHANNELS';
const STREAM_CACHE_KEY = 'NEXUS_HDRIP_STREAMS';
const CHANNELS_CACHE_TTL = 1000 * 60 * 60 * 6; // 6 小时自动更新频道列表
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
   * 获取所有电视直播频道列表（hd.rip 主源）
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
              this.cachedChannels = this.normalizeChannels(parsed.channels);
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

    // hd.rip 主源频道格式化并自动分类
    const formatted: LiveChannel[] = this.normalizeChannels(rawChannels);

    if (formatted.length === 0) {
      // 主源无返回：降级返回本地旧缓存
      try {
        const localData = localStorage.getItem(CHANNELS_CACHE_KEY);
        if (localData) {
          const parsed = JSON.parse(localData);
          if (parsed && Array.isArray(parsed.channels)) {
            this.cachedChannels = this.normalizeChannels(parsed.channels);
            return this.cachedChannels;
          }
        }
      } catch (e) {}
      return [];
    }

    this.cachedChannels = formatted;

    try {
      localStorage.setItem(CHANNELS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        channels: formatted
      }));
    } catch (e) {}

    return formatted;
  }

  /** 统一格式化 hd.rip 频道，并清理旧版本缓存中可能残留的备用源频道 */
  private static normalizeChannels(rawChannels: any[]): LiveChannel[] {
    return rawChannels
      .filter((item: any) => !item.sourceId || item.sourceId === 'hdrip')
      .map((item: any) => ({
        id: item.id,
        name: item.name ? String(item.name).trim() : `频道 ${item.id}`,
        codec: item.codec || '',
        ok: item.ok ?? 1,
        logo: item.logo ? (item.logo.startsWith('http') ? item.logo : `https://hd.rip${item.logo}`) : '',
        intro: item.intro || '',
        category: detectCategory(item.name || '', item.intro || ''),
      }));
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

    // 如果未过期（剩余时效 > 60 秒）且未要求强制刷新，直接返回缓存直链秒开
    if (!forceRefresh && cached && cached.playUrl && cached.expiresAt && nowSec < (cached.expiresAt - 60)) {
      if (isLocalProxyUrl(cached.playUrl)) {
        // 兼容旧版本缓存：旧缓存保存了随机端口的本地代理地址，重启后必然失效
        delete this.streamCache[channelId];
      } else {
        return this.proxyIfNeeded(cached.playUrl);
      }
    }

    // hd.rip 限流冷却期：完全不发 play.php 请求（重试只会延长封禁）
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
      const resolvedUrl: string = playData.url;
      const upstreamUrl: string = playData.rawUrl || resolvedUrl;
      // 拿到有效直链说明封禁已解除，复位限流退避
      this.resetHdripThrottle();
      // 解析签名过期时间戳 &e=...
      let expiresAt = nowSec + (playData.sig_ttl || 86400);
      const match = upstreamUrl.match(/[?&]e=(\d+)/);
      if (match && match[1]) {
        expiresAt = parseInt(match[1], 10);
      }

      // 只缓存真实直链，代理地址在返回时实时生成
      if (!isLocalProxyUrl(upstreamUrl)) {
        this.streamCache[channelId] = {
          playUrl: upstreamUrl,
          sigTtl: playData.sig_ttl || 86400,
          expiresAt,
          cachedAt: Date.now()
        };

        try {
          localStorage.setItem(STREAM_CACHE_KEY, JSON.stringify(this.streamCache));
        } catch (e) {}
      }

      return isLocalProxyUrl(resolvedUrl) ? resolvedUrl : this.proxyIfNeeded(upstreamUrl);
    }

    // 若获取失败但有旧的可用直链，作为兜底返回（限流冷却中的强制刷新除外——旧直链必然已被封禁）
    if (cached && cached.playUrl && !isLocalProxyUrl(cached.playUrl) && !hdripSkipNetwork) {
      return this.proxyIfNeeded(cached.playUrl);
    }

    if (this.isHdripThrottled()) {
      throw new Error('hd.rip 直播源限流冷却中，请稍后重试或切换其他频道');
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
