import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { LiveChannel, LiveCategory } from '../types/live';

const CHANNELS_CACHE_KEY = 'NEXUS_HDRIP_CHANNELS';
const STREAM_CACHE_KEY = 'NEXUS_HDRIP_STREAMS';
const CHANNELS_CACHE_TTL = 1000 * 60 * 60 * 6; // 6 小时自动更新频道列表

interface StreamCacheItem {
  playUrl: string;
  sigTtl: number;
  expiresAt: number; // 秒级时间戳
  cachedAt: number;  // 毫秒级时间戳
}

export class LiveTvService {
  private static cachedChannels: LiveChannel[] = [];
  private static streamCache: Record<number, StreamCacheItem> = {};
  private static androidCookie: string = '';
  private static isInitialized = false;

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
    if (typeof window !== 'undefined' && (window as any).electronAPI?.initLiveTv) {
      await (window as any).electronAPI.initLiveTv();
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
      const isDev = Boolean((import.meta as any).env?.DEV);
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
                category: this.detectCategory(c.name || '', c.intro || '')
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
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getLiveChannels) {
        const res = await (window as any).electronAPI.getLiveChannels();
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
        const isDev = Boolean((import.meta as any).env?.DEV);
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
      // 网络失败时降级返回本地旧缓存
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

    // 格式化并自动分类
    const formatted: LiveChannel[] = rawChannels.map((item: any) => {
      const channel: LiveChannel = {
        id: item.id,
        name: item.name ? item.name.trim() : `频道 ${item.id}`,
        codec: item.codec || '',
        ok: item.ok ?? 1,
        logo: item.logo ? (item.logo.startsWith('http') ? item.logo : `https://hd.rip${item.logo}`) : '',
        intro: item.intro || '',
        category: this.detectCategory(item.name || '', item.intro || '')
      };
      return channel;
    });

    this.cachedChannels = formatted;

    try {
      localStorage.setItem(CHANNELS_CACHE_KEY, JSON.stringify({
        savedAt: Date.now(),
        channels: formatted
      }));
    } catch (e) {}

    return formatted;
  }

  /**
   * 获取指定频道的同款直链
   * 自动判断过期时间 & 支持强制刷新
   * @param channelId 频道 ID
   * @param forceRefresh 是否强制换取新直链
   */
  static async getStreamUrl(channelId: number, forceRefresh: boolean = false): Promise<string> {
    const nowSec = Math.floor(Date.now() / 1000);
    const cached = this.streamCache[channelId];

    // 如果未过期（剩余时效 > 60 秒）且未要求强制刷新，直接返回缓存直链秒开
    if (!forceRefresh && cached && cached.playUrl && cached.expiresAt && nowSec < (cached.expiresAt - 60)) {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getLiveStreamProxyUrl && cached.playUrl.startsWith('https://hd.rip')) {
        try {
          return await (window as any).electronAPI.getLiveStreamProxyUrl(cached.playUrl);
        } catch (e) {}
      }
      return cached.playUrl;
    }

    let playData: any = null;

    try {
      if (typeof window !== 'undefined' && (window as any).electronAPI?.getLiveStream) {
        const res = await (window as any).electronAPI.getLiveStream(channelId);
        if (res && res.success && res.data && res.data.url) {
          playData = res.data;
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

        if (res.status === 403 || res.status === 404 || !data || !data.url || data.error === 'no_session') {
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
        const isDev = Boolean((import.meta as any).env?.DEV);
        const targetUrl = `https://hd.rip/api/play.php?id=${channelId}`;
        const url = isDev ? '/api/proxy?url=' + encodeURIComponent(targetUrl) : targetUrl;
        const res = await fetch(url, {
          headers: { 'Accept': 'application/json' },
          credentials: 'include'
        });
        if (res.ok) {
          playData = await res.json();
        }
      }
    } catch (err) {
      console.error(`[LiveTvService] 抓取频道 ${channelId} 直链失败:`, err);
    }

    if (playData && playData.url) {
      let finalUrl = playData.url;
      const refUrl = playData.rawUrl || finalUrl;
      // 解析签名过期时间戳 &e=...
      let expiresAt = nowSec + (playData.sig_ttl || 86400);
      const match = refUrl.match(/[?&]e=(\d+)/);
      if (match && match[1]) {
        expiresAt = parseInt(match[1], 10);
      }

      if (typeof window !== 'undefined' && (window as any).electronAPI?.getLiveStreamProxyUrl && finalUrl.startsWith('https://hd.rip')) {
        try {
          finalUrl = await (window as any).electronAPI.getLiveStreamProxyUrl(finalUrl);
        } catch (e) {}
      }

      this.streamCache[channelId] = {
        playUrl: finalUrl,
        sigTtl: playData.sig_ttl || 86400,
        expiresAt,
        cachedAt: Date.now()
      };

      try {
        localStorage.setItem(STREAM_CACHE_KEY, JSON.stringify(this.streamCache));
      } catch (e) {}

      return finalUrl;
    }

    // 若获取失败但有旧直链，作为兜底返回
    if (cached && cached.playUrl) {
      return cached.playUrl;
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

  /**
   * 智能分类算法：识别频道名与简介自动归类为 10 大专业分类
   */
  private static detectCategory(name: string, intro: string): LiveCategory {
    const text = `${name} ${intro}`.toLowerCase();

    // 1. 少儿动画
    const kidsKeywords = [
      '少儿', '动画', '卡通', 'cartoon', 'nick', 'disney', 'anime', '亲子', '幼幼', 
      'yo-yo', 'yoyo', 'kids', 'baby', 'ceria', 'animax', 'boomerang', 'cn '
    ];
    if (kidsKeywords.some(k => text.includes(k))) {
      return '少儿动画';
    }

    // 2. 纪录探索
    const docKeywords = [
      '探索', '地理', '纪实', '纪录', 'discovery', 'national geographic', 'nat geo', 
      'history', 'bbc earth', 'animal planet', 'love nature', 'dmax', 'tlc', 'ci频道', 'crime'
    ];
    if (docKeywords.some(k => text.includes(k))) {
      return '纪录探索';
    }

    // 3. 体育赛事
    const sportKeywords = ['体育', '网球', '高球', '足球', '篮球', 'sport', 'arena', 'supersport', 'eurosport', 'spotv', 'golf', 'nba', 'premier'];
    if (sportKeywords.some(k => text.includes(k))) {
      return '体育赛事';
    }

    // 4. 新闻资讯
    const newsKeywords = ['新闻', '资讯', 'news', 'cbs news', 'cnn', 'bbc news', 'france 24', 'al jazeera', '寰宇新闻', '年代新闻'];
    if (newsKeywords.some(k => text.includes(k))) {
      return '新闻资讯';
    }

    // 5. 港澳台 / 台湾精选
    const twKeywords = [
      '台湾', '中视', '华视', '民视', '三立', '东森', 'tvbs', '纬来', '八大', '年代',
      '龙祥', '博斯', '靖天', '公视', '客家', '大爱', '壹电视', '非凡', '台视', '镜电视',
      '国会', '原住民族', 'momo', '风水世家'
    ];
    const hkKeywords = ['香港', 'tvb', '翡翠', 'now', 'viu', '凤凰', '无线', '明珠', '澳亚', '澳门'];

    if (twKeywords.some(k => text.includes(k))) {
      return '台湾精选';
    }
    if (hkKeywords.some(k => text.includes(k))) {
      return '港澳台';
    }

    // 6. 新马东南亚
    const seaKeywords = ['马来西亚', 'astro', 'malaysia', '新加坡', '8tv', 'tv3', 'bernama', 'citra', 'ria', 'oasis', 'warnaa', 'vinmeen', 'qj', 'boo'];
    if (seaKeywords.some(k => text.includes(k))) {
      return '新马东南亚';
    }

    // 7. 国际欧美
    const globalKeywords = ['bbc', 'cbs', 'france', 'arirang', 'nhk', 'kbs', 'sbs', 'dw', 'voa', '欧美', '韩国', '日本', '美国', '英国', 'hgtv'];
    if (globalKeywords.some(k => text.includes(k))) {
      return '国际欧美';
    }

    // 8. 影视综合
    const movieKeywords = ['电影', '影院', 'hbo', '戏剧', '剧场', '影剧', 'cinema', 'action', 'hits', 'fox movies', 'warner', 'axn'];
    if (movieKeywords.some(k => text.includes(k))) {
      return '影视综合';
    }

    return '影视综合';
  }
}
