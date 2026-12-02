import { ref } from 'vue';
import type { VideoDetail, VideoEpisode } from '../types/video';
import { Capacitor } from '@capacitor/core';

/**
 * 视频下载缓存服务：
 * - 安卓端：交给原生前台服务后台下载（退出页面/锁屏不中断），完成后通过
 *   应用内本地 HTTP 服务（http://127.0.0.1:port）回放；
 * - 桌面 Electron / 开发 Web：下载进 IndexedDB，播放器通过「缓存优先 Loader」
 *   读取，未命中分片自动走网络（边下边看），全部完成后可离线播放。
 *
 * 缓存键与播放键严格一致（IndexedDB 路径）：统一走 PlayerView 同款 URL 解析。
 */

const DB_NAME = 'nexus-player-cache';
const DB_VERSION = 1;
const BLOB_STORE = 'blobs';
const META_STORE = 'metas';

export type CacheStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'error';

export interface CachedEpisodeMeta {
  key: string;              // 剧集原始播放地址（未加代理前缀）
  videoId: string;
  videoTitle: string;
  cover?: string;
  episodeName: string;
  lineName: string;
  kind: 'hls' | 'mp4';
  status: CacheStatus;
  progress: number;         // 0..1
  downloadedBytes: number;
  segmentCount: number;
  downloadedSegments: number;
  downloadedKeys: string[]; // 已写入 blobs 的资源键（分片/清单/密钥），用于断点续传与删除
  error: string;
  createdAt: number;
  updatedAt: number;
}

interface BlobRecord {
  k: 'text' | 'buf';
  d: string | ArrayBuffer;
}

/* ------------------------------------------------------------------ */
/* 纯函数：HLS 清单解析（导出供单元测试）                                */
/* ------------------------------------------------------------------ */

export interface ParsedHls {
  isMaster: boolean;
  variants: { url: string; bandwidth: number }[];
  segments: string[];
  keyUris: string[];
  mapUris: string[];
}

export function resolveUrl(line: string, baseAbs: string): string {
  try {
    return new URL(line, baseAbs).href;
  } catch (e) {
    return line;
  }
}

/**
 * 解析 m3u8 文本。
 * - master：返回各码率变体（绝对地址，按带宽降序）；
 * - media：返回全部分片（绝对地址）+ 密钥/初始化段地址；
 * - baseAbs 必须是绝对地址（与 hls.js 相同的相对地址解析基准）。
 */
export function parseHlsPlaylist(text: string, baseAbs: string): ParsedHls {
  const lines = (text || '').split(/\r?\n/).map(l => l.trim());
  const result: ParsedHls = { isMaster: false, variants: [], segments: [], keyUris: [], mapUris: [] };

  const collectAttrUri = (line: string): string | null => {
    const m = line.match(/URI="([^"]+)"/i);
    return m ? resolveUrl(m[1], baseAbs) : null;
  };

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      result.isMaster = true;
      continue;
    }
    if (line.startsWith('#')) {
      if (line.startsWith('#EXT-X-KEY')) {
        // METHOD=NONE 无密钥
        if (!/METHOD=NONE/i.test(line)) {
          const uri = collectAttrUri(line);
          if (uri) result.keyUris.push(uri);
        }
      } else if (line.startsWith('#EXT-X-MAP')) {
        const uri = collectAttrUri(line);
        if (uri) result.mapUris.push(uri);
      }
      continue;
    }
  }

  if (result.isMaster) {
    // 重新按顺序配对：每个 #EXT-X-STREAM-INF 后紧跟一行变体地址
    result.variants = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
        const next = lines[i + 1];
        if (next && !next.startsWith('#')) {
          result.variants.push({
            url: resolveUrl(next, baseAbs),
            bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : 0,
          });
        }
      }
    }
    result.variants.sort((a, b) => b.bandwidth - a.bandwidth);
  } else {
    result.segments = lines
      .filter(l => !l.startsWith('#'))
      .map(l => resolveUrl(l, baseAbs));
  }

  return result;
}

/**
 * 与 PlayerView 的 masterQuery 规则保持一致：
 * 源地址带查询串时，hls.js 播放路径会给缺少查询串的分片补上同样的查询串，
 * 下载侧必须生成完全相同的键才能命中缓存。
 */
export function appendSourceQuery(url: string, sourceQuery: string): string {
  if (!sourceQuery) return url;
  if (url.includes('?')) return url;
  if (url.includes('127.0.0.1:')) return url;
  return url + sourceQuery;
}

export function extractSourceQuery(url: string): string {
  if (!url) return '';
  const qIdx = url.indexOf('?');
  if (qIdx === -1) return '';
  if (url.includes('127.0.0.1:')) return '';
  return url.slice(qIdx);
}

/** 从集名中提取集序号（第01集 / EP01 / 01 → 1） */
export function episodeNumber(name: string): number | null {
  const m = (name || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

/* ------------------------------------------------------------------ */
/* 服务主体                                                            */
/* ------------------------------------------------------------------ */

const isElectronEnv = typeof window !== 'undefined' && Boolean((window as any).electronAPI);
const isDevEnv = Boolean(import.meta.env.DEV);

function sanitizeEpisodeUrl(raw: string): string {
  return (raw || '').replace(/\\\//g, '/').trim();
}

/** 与 PlayerView 相同的播放地址解析，保证缓存键 = 播放键 */
async function resolvePlaybackUrl(rawUrl: string): Promise<string> {
  let url = sanitizeEpisodeUrl(rawUrl);
  if (!url) return url;
  if (isElectronEnv) {
    const api = (window as any).electronAPI;
    try {
      if (api?.getStreamProxyUrl) {
        url = (await api.getStreamProxyUrl(url)) || url;
      }
    } catch (e) { /* 代理不可用时回退直连 */ }
    return url;
  }
  if (!Capacitor.isNativePlatform() && isDevEnv) {
    if (!url.includes('/api/proxy') && !url.includes('localhost:') && !url.includes('127.0.0.1')) {
      if (url.startsWith('http://')) return `/api/proxy/http/${url.slice(7)}`;
      if (url.startsWith('https://')) return `/api/proxy/https/${url.slice(8)}`;
    }
  }
  return url;
}

/** 相对地址解析的绝对基准（dev 代理路径是相对根路径的） */
function absoluteBase(url: string): string {
  if (typeof location !== 'undefined' && /^https?:\/\//i.test(url)) return url;
  if (typeof location !== 'undefined') {
    try {
      return new URL(url, location.href).href;
    } catch (e) { /* fallthrough */ }
  }
  return url;
}

/** 与播放同源的下载通道（dev web 需要 /api/proxy 前缀；Electron 传入的已是本地代理地址） */
function toFetchUrl(resolvedUrl: string): string {
  if (isElectronEnv) return resolvedUrl;
  if (!Capacitor.isNativePlatform() && isDevEnv) {
    if (/^https?:\/\//i.test(resolvedUrl)) {
      if (resolvedUrl.startsWith('http://')) return `/api/proxy/http/${resolvedUrl.slice(7)}`;
      return `/api/proxy/https/${resolvedUrl.slice(8)}`;
    }
  }
  return resolvedUrl;
}

function formatNow(): number {
  return Date.now();
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

class DownloadCacheServiceCore {
  private db: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  /** 响应式元数据表（UI 徽标 / 管理弹窗直接订阅） */
  public metas = ref<Record<string, CachedEpisodeMeta>>({});

  private queue: string[] = [];         // 待下载剧集 key 队列（顺序下载，分片并发）
  private activeKey: string | null = null;
  private aborters = new Map<string, AbortController>();
  private lastEmitAt = 0;
  private inited = false;
  private nativeListenerBound = false;
  /** 原生后台服务调用失败时，本次会话降级为网页下载（前台） */
  private nativeFallback = false;

  /* ---------------- 原生桥（安卓后台下载） ---------------- */

  private get nativeCache(): any | null {
    if (this.nativeFallback) return null;
    if (Capacitor.getPlatform() !== 'android') return null;
    return (Capacitor as any).Plugins?.CachePlugin ?? null;
  }

  public get nativeMode(): boolean {
    return Boolean(this.nativeCache);
  }

  private bindNativeListener() {
    if (this.nativeListenerBound || !this.nativeCache?.addListener) return;
    this.nativeListenerBound = true;
    try {
      this.nativeCache.addListener('downloadProgress', (data: any) => {
        const tasks = data?.tasks;
        if (!Array.isArray(tasks)) return;
        const next: Record<string, CachedEpisodeMeta> = { ...this.metas.value };
        for (const t of tasks) {
          if (!t?.key) continue;
          const prev = next[t.key];
          next[t.key] = {
            key: t.key,
            videoId: t.videoId || prev?.videoId || '',
            videoTitle: t.title || prev?.videoTitle || '未知影片',
            cover: prev?.cover || '',
            episodeName: t.episode || prev?.episodeName || '',
            lineName: t.line || prev?.lineName || '',
            kind: t.kind === 'mp4' ? 'mp4' : 'hls',
            status: t.status || 'paused',
            progress: Number(t.progress) || 0,
            downloadedBytes: Number(t.downloadedBytes) || 0,
            segmentCount: Number(t.segmentCount) || 0,
            downloadedSegments: Number(t.downloadedSegments) || 0,
            downloadedKeys: [],
            error: t.error || '',
            createdAt: prev?.createdAt || Number(t.createdAt) || Date.now(),
            updatedAt: Date.now(),
          };
        }
        this.metas.value = next;
      });
    } catch (e) { /* 事件不可用时依赖手动 list() */ }
  }

  /* ---------------- IndexedDB 基础 ---------------- */

  private openDb(): Promise<IDBDatabase | null> {
    if (this.db) return Promise.resolve(this.db);
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        console.warn('[DownloadCache] 当前环境不支持 IndexedDB，缓存功能不可用');
        resolve(null);
        return;
      }
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(BLOB_STORE)) db.createObjectStore(BLOB_STORE);
          if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
        };
        req.onsuccess = () => {
          this.db = req.result;
          resolve(req.result);
        };
        req.onerror = () => {
          console.warn('[DownloadCache] 打开数据库失败:', req.error);
          resolve(null);
        };
      } catch (e) {
        console.warn('[DownloadCache] 初始化数据库异常:', e);
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private async idbPut(store: string, key: string, value: unknown): Promise<boolean> {
    const db = await this.openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  private async idbGet<T>(store: string, key: string): Promise<T | null> {
    const db = await this.openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  private async idbDeleteKeys(store: string, keys: string[]): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        keys.forEach(k => os.delete(k));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }

  private async idbClearStore(store: string): Promise<void> {
    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }

  private async loadAllMetas(): Promise<Record<string, CachedEpisodeMeta>> {
    const db = await this.openDb();
    if (!db) return {};
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).getAll();
        req.onsuccess = () => {
          const map: Record<string, CachedEpisodeMeta> = {};
          (req.result || []).forEach((m: CachedEpisodeMeta) => {
            // 上次退出时正在下载的任务 → 标记为「等待中」，启动后自动续传
            // （腾讯视频式：刷新/重开页面不丢下载进度；显式暂停的任务保持暂停）
            if (m.status === 'downloading') {
              m.status = 'queued';
              m.error = '';
            }
            map[m.key] = m;
          });
          resolve(map);
        };
        req.onerror = () => resolve({});
      } catch (e) {
        resolve({});
      }
    });
  }

  private async persistMeta(meta: CachedEpisodeMeta): Promise<void> {
    await this.idbPut(META_STORE, meta.key, JSON.parse(JSON.stringify(meta)));
  }

  private emitMeta(meta: CachedEpisodeMeta, force = false) {
    const now = Date.now();
    if (!force && now - this.lastEmitAt < 500) {
      // 高频分片进度节流：仅更新内存引用，定时统一刷新
      this.metas.value[meta.key] = meta;
      return;
    }
    this.lastEmitAt = now;
    this.metas.value = { ...this.metas.value, [meta.key]: meta };
  }

  /* ---------------- 公共 API ---------------- */

  public async init(): Promise<void> {
    if (this.inited) return;
    this.inited = true;
    if (this.nativeCache) {
      this.bindNativeListener();
      await this.syncFromNative();
      // 自动续传：原生注册表里「等待中」的任务重新入队（服务启动后继续下载）
      for (const m of Object.values(this.metas.value)) {
        if (m.status !== 'queued') continue;
        void this.nativeCache.enqueue({
          key: m.key,
          url: m.key,
          videoId: m.videoId,
          title: m.videoTitle,
          episode: m.episodeName,
          line: m.lineName,
          kind: m.kind,
        })
          .then(() => {
            if (m.downloadedBytes === 0 && m.downloadedSegments === 0) this.armNativeWatchdog(m);
          })
          .catch(() => { /* 服务不可用时保持等待中，下次入队重试 */ });
      }
      return;
    }
    const metas = await this.loadAllMetas();
    this.metas.value = metas;
    // 自动续传：把上次中断的「等待中」任务重新排入队列继续下载
    const resumed = Object.values(metas)
      .filter(m => m.status === 'queued')
      .map(m => m.key);
    if (resumed.length > 0) {
      this.queue.push(...resumed);
      void this.pumpQueue();
    }
  }

  private async syncFromNative(): Promise<void> {
    try {
      const res = await this.nativeCache.list();
      const tasks = res?.tasks || [];
      const next: Record<string, CachedEpisodeMeta> = { ...this.metas.value };
      for (const t of tasks) {
        if (!t?.key) continue;
        const prev = next[t.key];
        next[t.key] = {
          key: t.key,
          videoId: t.videoId || prev?.videoId || '',
          videoTitle: t.title || prev?.videoTitle || '未知影片',
          cover: prev?.cover || '',
          episodeName: t.episode || prev?.episodeName || '',
          lineName: t.line || prev?.lineName || '',
          kind: t.kind === 'mp4' ? 'mp4' : 'hls',
          status: t.status || 'paused',
          progress: Number(t.progress) || 0,
          downloadedBytes: Number(t.downloadedBytes) || 0,
          segmentCount: Number(t.segmentCount) || 0,
          downloadedSegments: Number(t.downloadedSegments) || 0,
          downloadedKeys: [],
          error: t.error || '',
          createdAt: prev?.createdAt || Number(t.createdAt) || Date.now(),
          updatedAt: Date.now(),
        };
      }
      this.metas.value = next;
    } catch (e) {
      console.warn('[DownloadCache] 原生缓存列表读取失败:', e);
    }
  }

  public get available(): boolean {
    if (this.nativeMode) return true;
    return typeof indexedDB !== 'undefined';
  }

  private metaKeyOf(rawEpisodeUrl: string): string {
    return sanitizeEpisodeUrl(rawEpisodeUrl);
  }

  public getMeta(rawEpisodeUrl: string): CachedEpisodeMeta | null {
    return this.metas.value[this.metaKeyOf(rawEpisodeUrl)] || null;
  }

  /** 剧集是否已完整缓存（可离线播放） */
  public isCached(rawEpisodeUrl: string): boolean {
    const m = this.getMeta(rawEpisodeUrl);
    return Boolean(m && m.status === 'done');
  }

  /** 读取缓存资源（Loader 用）：返回 ArrayBuffer 或文本 */
  public async getResource(resourceUrl: string): Promise<BlobRecord | null> {
    if (!resourceUrl) return null;
    return this.idbGet<BlobRecord>(BLOB_STORE, resourceUrl);
  }

  /** 生成 MP4 本地播放地址（Blob URL） */
  public async getMp4BlobUrl(rawEpisodeUrl: string): Promise<string | null> {
    const meta = this.getMeta(rawEpisodeUrl);
    if (!meta || meta.status !== 'done' || meta.kind !== 'mp4') return null;
    const resolved = await resolvePlaybackUrl(meta.key);
    const rec = await this.getResource(resolved);
    if (!rec || rec.k !== 'buf') return null;
    try {
      return URL.createObjectURL(new Blob([rec.d as ArrayBuffer], { type: 'video/mp4' }));
    } catch (e) {
      return null;
    }
  }

  /** 入队下载一集（重复入队时若已完成则直接跳过） */
  public enqueueEpisode(
    video: Pick<VideoDetail, 'id' | 'title' | 'cover'>,
    lineName: string,
    ep: VideoEpisode,
    kindHint: 'hls' | 'mp4' | 'auto' = 'auto'
  ): CachedEpisodeMeta | null {
    if (!this.available) return null;
    const key = this.metaKeyOf(ep.url);
    const existing = this.metas.value[key];
    if (existing && (existing.status === 'done' || existing.status === 'downloading')) {
      return existing;
    }

    const isMp4 = kindHint === 'mp4' || (kindHint === 'auto' && /\.mp4(?:[?#]|$)/i.test(sanitizeEpisodeUrl(ep.url)));
    // 腾讯视频式队列语义：同一时刻只有一个「正在缓存」，其余显示「等待中」
    const busy = this.nativeMode
      ? Object.values(this.metas.value).some(m => m.status === 'downloading')
      : this.activeKey !== null || this.queue.length > 0;
    const meta: CachedEpisodeMeta = existing || {
      key,
      videoId: video.id,
      videoTitle: video.title || '未知影片',
      cover: video.cover || '',
      episodeName: ep.name || '未知剧集',
      lineName: lineName || '默认线路',
      kind: isMp4 ? 'mp4' : 'hls',
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      segmentCount: 0,
      downloadedSegments: 0,
      downloadedKeys: [],
      error: '',
      createdAt: formatNow(),
      updatedAt: formatNow(),
    };
    meta.status = busy ? 'queued' : 'downloading';
    meta.error = '';
    meta.updatedAt = formatNow();
    this.emitMeta(meta, true);

    if (this.nativeMode) {
      void this.nativeCache.enqueue({
        key,
        url: meta.key,
        videoId: meta.videoId,
        title: meta.videoTitle,
        episode: meta.episodeName,
        line: meta.lineName,
        kind: meta.kind,
      })
        .then(() => this.armNativeWatchdog(meta))
        .catch((e: any) => {
          // 原生后台服务不可用（插件缺失/服务启动失败）：降级为网页前台下载
          console.warn('[DownloadCache] 原生后台服务不可用，降级为网页下载:', e);
          this.nativeFallback = true;
          meta.status = 'downloading';
          this.emitMeta(meta, true);
          void this.persistMeta(meta);
          if (!this.queue.includes(key) && this.activeKey !== key) {
            this.queue.push(key);
          }
          void this.pumpQueue();
        });
      return meta;
    }

    void this.persistMeta(meta);
    if (!this.queue.includes(key) && this.activeKey !== key) {
      this.queue.push(key);
    }
    void this.pumpQueue();
    return meta;
  }

  /** 缓存整条线路的全部剧集（自动跳过已缓存） */
  public enqueueAllEpisodes(
    video: Pick<VideoDetail, 'id' | 'title' | 'cover' | 'lines'>,
    lineIndex: number,
    kindHint: 'hls' | 'mp4' | 'auto' = 'auto'
  ): number {
    const line = video.lines?.[lineIndex];
    if (!line || line.episodes.length === 0) return 0;
    const lineName = line.sourceName || `线路 ${lineIndex + 1}`;
    line.episodes.forEach((ep: VideoEpisode) => {
      this.enqueueEpisode(video, lineName, ep, kindHint);
    });
    return this.queue.length;
  }

  public pauseEpisode(rawEpisodeUrl: string): void {
    const key = this.metaKeyOf(rawEpisodeUrl);
    const meta = this.metas.value[key];
    if (this.nativeMode) {
      void this.nativeCache.cancel({ key }).catch(() => {});
      if (meta && (meta.status === 'downloading' || meta.status === 'queued')) {
        meta.status = 'paused';
        meta.updatedAt = formatNow();
        this.emitMeta(meta, true);
      }
      return;
    }
    this.queue = this.queue.filter(k => k !== key);
    const aborter = this.aborters.get(key);
    if (aborter) aborter.abort();
    // 关键：从中止器映射中移除，否则「继续」时会复用已中止的控制器，
    // 所有请求瞬间失败，表现为永远停在暂停/失败
    this.aborters.delete(key);
    if (meta && (meta.status === 'downloading' || meta.status === 'queued')) {
      meta.status = 'paused';
      meta.updatedAt = formatNow();
      this.emitMeta(meta, true);
      void this.persistMeta(meta);
    }
    if (this.activeKey === key) {
      this.activeKey = null;
      void this.pumpQueue();
    }
  }

  public resumeEpisode(rawEpisodeUrl: string): void {
    const key = this.metaKeyOf(rawEpisodeUrl);
    const meta = this.metas.value[key];
    if (!meta || meta.status === 'done' || meta.status === 'downloading') return;
    const busy = this.nativeMode
      ? Object.values(this.metas.value).some(m => m.status === 'downloading')
      : this.activeKey !== null || this.queue.length > 0;
    if (this.nativeMode) {
      // 原生：重新 enqueue 即续传（服务端跳过已存在分片）
      void this.nativeCache.enqueue({
        key,
        url: meta.key,
        videoId: meta.videoId,
        title: meta.videoTitle,
        episode: meta.episodeName,
        line: meta.lineName,
        kind: meta.kind,
      })
        .then(() => this.armNativeWatchdog(meta))
        .catch(() => {
          this.nativeFallback = true;
          meta.status = 'downloading';
          this.emitMeta(meta, true);
          void this.persistMeta(meta);
          if (!this.queue.includes(key) && this.activeKey !== key) {
            this.queue.push(key);
          }
          void this.pumpQueue();
        });
      return;
    }
    meta.status = busy ? 'queued' : 'downloading';
    meta.error = '';
    meta.updatedAt = formatNow();
    this.emitMeta(meta, true);
    void this.persistMeta(meta);
    if (!this.queue.includes(key) && this.activeKey !== key) {
      this.queue.push(key);
    }
    void this.pumpQueue();
  }

  /**
   * 网页下载看门狗：仅针对**当前真正在下载**的任务，
   * 入队 15 秒仍无任何字节落地 → 把真实原因暴露为错误。
   * 注意：不能把「等待中」的排队任务算进来——并发缓存多集时，
   * 排在后面的任务本来就不会有字节，否则会被误判为下载失败。
   */
  private armIdbWatchdog(meta: CachedEpisodeMeta): void {
    setTimeout(() => {
      const m = this.metas.value[meta.key];
      if (!m) return;
      if (
        this.activeKey === m.key &&
        m.status === 'downloading' &&
        m.downloadedSegments === 0 &&
        m.downloadedBytes === 0
      ) {
        m.status = 'error';
        m.error = `下载未能开始（${m.error || '网络不可达或存储不可用'}），请检查网络后点「重试」`;
        m.updatedAt = formatNow();
        this.emitMeta(m, true);
        void this.persistMeta(m);
      }
    }, 15000);
  }

  public async removeEpisode(rawEpisodeUrl: string): Promise<void> {
    const key = this.metaKeyOf(rawEpisodeUrl);
    if (this.nativeMode) {
      try {
        await this.nativeCache.remove({ key });
      } catch (e) { /* ignore */ }
      const next = { ...this.metas.value };
      delete next[key];
      this.metas.value = next;
      return;
    }
    this.queue = this.queue.filter(k => k !== key);
    this.pauseEpisode(key);
    const meta = this.metas.value[key];
    if (meta?.downloadedKeys?.length) {
      await this.idbDeleteKeys(BLOB_STORE, meta.downloadedKeys);
    }
    await this.idbPut(META_STORE, key, null);
    await this.idbDeleteKeys(META_STORE, [key]);
    const next = { ...this.metas.value };
    delete next[key];
    this.metas.value = next;
  }

  public async clearAll(): Promise<void> {
    if (this.nativeMode) {
      try {
        await this.nativeCache.clearAll();
      } catch (e) { /* ignore */ }
      this.metas.value = {};
      return;
    }
    this.queue = [];
    this.aborters.forEach(a => a.abort());
    this.aborters.clear();
    this.activeKey = null;
    await this.idbClearStore(BLOB_STORE);
    await this.idbClearStore(META_STORE);
    this.metas.value = {};
  }

  /**
   * 获取已缓存剧集的本地回放地址（仅安卓原生模式）：
   * HLS 返回本地 m3u8，MP4 返回本地文件（均走应用内 127.0.0.1 HTTP 服务）。
   */
  public async getLocalPlayUrl(rawEpisodeUrl: string): Promise<string | null> {
    if (!this.nativeMode) return null;
    const meta = this.getMeta(rawEpisodeUrl);
    if (!meta || meta.status !== 'done') return null;
    try {
      const res = await this.nativeCache.getLocalUrl({ key: meta.key, kind: meta.kind });
      return res?.url || null;
    } catch (e) {
      return null;
    }
  }

  /** 剧集是否正在下载 */
  public isDownloading(rawEpisodeUrl: string): boolean {
    const m = this.getMeta(rawEpisodeUrl);
    return Boolean(m && m.status === 'downloading');
  }

  /**
   * 跨线路查找同集缓存：当前线路播不了时，若有其他线路已缓存同一集，
   * 返回该缓存（key 即可播放的本地/缓存地址）。
   * 匹配规则：同 videoId + 集名相同，或集名中的数字相同（第01集 / EP01）。
   */
  public findCachedMetaForEpisode(
    videoId: string,
    episodeName: string,
    excludeUrl?: string
  ): CachedEpisodeMeta | null {
    const num = episodeNumber(episodeName);
    const candidates = Object.values(this.metas.value).filter(
      m => m.status === 'done' && m.videoId === videoId && m.key !== excludeUrl
    );
    return (
      candidates.find(m => m.episodeName === episodeName) ||
      (num !== null ? candidates.find(m => episodeNumber(m.episodeName) === num) : null) ||
      null
    );
  }

  /** 影片级：全部暂停（下载中 + 等待中） */
  public pauseVideo(videoId: string): number {
    let n = 0;
    Object.values(this.metas.value).forEach(m => {
      if (m.videoId === videoId && (m.status === 'downloading' || m.status === 'queued')) {
        this.pauseEpisode(m.key);
        n++;
      }
    });
    return n;
  }

  /** 影片级：全部继续（暂停/失败/等待 → 重新入队） */
  public resumeVideo(videoId: string): number {
    let n = 0;
    Object.values(this.metas.value).forEach(m => {
      if (m.videoId === videoId && (m.status === 'paused' || m.status === 'error')) {
        this.resumeEpisode(m.key);
        n++;
      }
    });
    return n;
  }

  /** 影片级：删除整部影片的全部缓存 */
  public async removeVideo(videoId: string): Promise<void> {
    const keys = Object.values(this.metas.value)
      .filter(m => m.videoId === videoId)
      .map(m => m.key);
    for (const key of keys) {
      await this.removeEpisode(key);
    }
  }

  /** 全局：暂停全部任务 */
  public pauseAll(): void {
    Object.values(this.metas.value).forEach(m => {
      if (m.status === 'downloading' || m.status === 'queued') {
        this.pauseEpisode(m.key);
      }
    });
  }

  /** 全局：开始全部任务 */
  public resumeAll(): void {
    Object.values(this.metas.value).forEach(m => {
      if (m.status === 'paused' || m.status === 'error') {
        this.resumeEpisode(m.key);
      }
    });
  }

  public hasActiveTask(): boolean {
    return Object.values(this.metas.value).some(
      m => m.status === 'downloading' || m.status === 'queued'
    );
  }

  public totalBytes(): number {
    return Object.values(this.metas.value).reduce((sum, m) => sum + (m.downloadedBytes || 0), 0);
  }

  public cachedCount(): number {
    return Object.values(this.metas.value).filter(m => m.status === 'done').length;
  }

  public async quotaInfo(): Promise<{ usage: number; quota: number }> {
    try {
      if (navigator?.storage?.estimate) {
        const est = await navigator.storage.estimate();
        return { usage: est.usage || 0, quota: est.quota || 0 };
      }
    } catch (e) { /* ignore */ }
    return { usage: 0, quota: 0 };
  }

  /* ---------------- 下载核心 ---------------- */

  private activeAborter(key: string): AbortController {
    let a = this.aborters.get(key);
    // 已中止的控制器不能复用（signal.aborted=true 会让所有请求立即失败）
    if (!a || a.signal.aborted) {
      a = new AbortController();
      this.aborters.set(key, a);
    }
    return a;
  }

  /**
   * 原生下载看门狗：仅针对正在下载的任务，
   * 12 秒仍无任何字节落地 → 判定后台服务未生效，标记为可重试的错误。
   * 「等待中」的排队任务不参与判断（并发缓存多集时它们本来就没有字节）。
   */
  private armNativeWatchdog(meta: CachedEpisodeMeta): void {
    setTimeout(() => {
      const m = this.metas.value[meta.key];
      if (!m) return;
      if (
        m.status === 'downloading' &&
        m.downloadedSegments === 0 &&
        m.downloadedBytes === 0
      ) {
        m.status = 'error';
        m.error = '后台下载服务未响应，请检查通知/后台权限后点「重试」';
        m.updatedAt = formatNow();
        this.emitMeta(m, true);
        void this.persistMeta(m);
      }
    }, 12000);
  }

  private async pumpQueue(): Promise<void> {
    if (this.activeKey) return;
    const next = this.queue.shift();
    if (!next) return;
    const meta = this.metas.value[next];
    if (!meta || (meta.status !== 'downloading' && meta.status !== 'queued')) {
      void this.pumpQueue();
      return;
    }
    this.activeKey = next;
    // 队列头任务转「正在缓存」（腾讯视频语义：等待中 → 正在缓存）
    meta.status = 'downloading';
    meta.updatedAt = formatNow();
    this.emitMeta(meta, true);
    void this.persistMeta(meta);
    // 只有真正开始下载的任务才启动看门狗（排队中的任务不该被判失败）
    this.armIdbWatchdog(meta);
    try {
      if (meta.kind === 'mp4') {
        await this.downloadMp4(meta);
      } else {
        await this.downloadHls(meta);
      }
    } catch (e: any) {
      if (meta.status === 'downloading') {
        meta.status = 'error';
        meta.error = e?.message || String(e);
        meta.updatedAt = formatNow();
        this.emitMeta(meta, true);
        void this.persistMeta(meta);
      }
    } finally {
      if (this.activeKey === next) this.activeKey = null;
      this.aborters.delete(next);
      void this.pumpQueue();
    }
  }

  private async fetchBuffer(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
    const res = await fetch(toFetchUrl(url), { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.arrayBuffer();
  }

  private async fetchText(url: string, signal: AbortSignal): Promise<string> {
    const res = await fetch(toFetchUrl(url), { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  }

  private async storeBufferResource(url: string, data: ArrayBuffer, meta: CachedEpisodeMeta): Promise<number> {
    const ok = await this.idbPut(BLOB_STORE, url, { k: 'buf', d: data } as BlobRecord);
    if (!ok) throw new Error('存储空间不足或不可写');
    if (!meta.downloadedKeys.includes(url)) meta.downloadedKeys.push(url);
    return data.byteLength || 0;
  }

  private async storeTextResource(url: string, text: string, meta: CachedEpisodeMeta): Promise<void> {
    const ok = await this.idbPut(BLOB_STORE, url, { k: 'text', d: text } as BlobRecord);
    if (!ok) throw new Error('存储空间不足或不可写');
    if (!meta.downloadedKeys.includes(url)) meta.downloadedKeys.push(url);
  }

  private async downloadMp4(meta: CachedEpisodeMeta): Promise<void> {
    const aborter = this.activeAborter(meta.key);
    const resolved = await resolvePlaybackUrl(meta.key);
    const buf = await this.fetchBuffer(resolved, aborter.signal);
    const bytes = await this.storeBufferResource(resolved, buf, meta);
    meta.downloadedBytes = bytes;
    meta.segmentCount = 1;
    meta.downloadedSegments = 1;
    meta.progress = 1;
    meta.status = 'done';
    meta.updatedAt = formatNow();
    this.emitMeta(meta, true);
    await this.persistMeta(meta);
  }

  private async downloadHls(meta: CachedEpisodeMeta): Promise<void> {
    const aborter = this.activeAborter(meta.key);
    const signal = aborter.signal;

    const rawSource = await resolvePlaybackUrl(meta.key);
    const masterUrl = absoluteBase(rawSource);
    const sourceQuery = extractSourceQuery(rawSource);

    // 1) 拉取入口清单（master 或 media）
    const entryText = await this.fetchText(masterUrl, signal);
    const entryParsed = parseHlsPlaylist(entryText, masterUrl);
    await this.storeTextResource(masterUrl, entryText, meta);

    let mediaUrl = masterUrl;
    let mediaText = entryText;

    if (entryParsed.isMaster) {
      const best = entryParsed.variants[0];
      if (!best) throw new Error('master 清单无可用码率');
      // 变体清单地址与 hls.js 相同：相对 master 地址解析，不追加源查询串
      mediaUrl = absoluteBase(best.url);
      mediaText = await this.fetchText(mediaUrl, signal);
      await this.storeTextResource(mediaUrl, mediaText, meta);
    }

    const parsed = parseHlsPlaylist(mediaText, mediaUrl);
    const mediaQuery = extractSourceQuery(mediaUrl);
    // 播放路径的分片键 = 分片地址（可能带源查询串补齐）
    const segKeyOf = (seg: string) => appendSourceQuery(seg, mediaQuery || sourceQuery);

    // 2) 密钥与 EXT-X-MAP（小文件，先下）
    for (const keyUri of parsed.keyUris) {
      const buf = await this.fetchBuffer(keyUri, signal);
      await this.storeBufferResource(keyUri, buf, meta);
    }
    for (const mapUri of parsed.mapUris) {
      const mapKey = appendSourceQuery(mapUri, mediaQuery || sourceQuery);
      const buf = await this.fetchBuffer(mapKey, signal);
      await this.storeBufferResource(mapKey, buf, meta);
    }

    // 3) 分片并发下载（断点续传：跳过已存储键）
    const pending = parsed.segments.map(segKeyOf).filter(u => !meta.downloadedKeys.includes(u));
    meta.segmentCount = parsed.segments.length;
    meta.downloadedSegments = parsed.segments.length - pending.length;

    const emitProgress = async (force = false) => {
      meta.downloadedSegments = parsed.segments.length - pending.filter(u => !meta.downloadedKeys.includes(u)).length;
      meta.progress = parsed.segments.length > 0
        ? Math.min(1, meta.downloadedSegments / parsed.segments.length)
        : 1;
      meta.updatedAt = formatNow();
      this.emitMeta(meta, force);
    };

    const CONCURRENCY = 4;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pending.length)) }, async () => {
      while (cursor < pending.length) {
        if (signal.aborted) throw new Error('已暂停');
        const idx = cursor++;
        const url = pending[idx];
        try {
          const buf = await this.fetchBuffer(url, signal);
          const bytes = await this.storeBufferResource(url, buf, meta);
          meta.downloadedBytes += bytes;
          await emitProgress();
        } catch (err: any) {
          if (signal.aborted) throw new Error('已暂停');
          // 单分片重试 1 次
          try {
            const buf = await this.fetchBuffer(url, signal);
            const bytes = await this.storeBufferResource(url, buf, meta);
            meta.downloadedBytes += bytes;
            await emitProgress();
          } catch (err2: any) {
            if (signal.aborted) throw new Error('已暂停');
            throw new Error(`分片下载失败: ${url.slice(0, 80)} (${err2?.message || err2})`);
          }
        }
        void this.persistMeta(meta);
      }
    });
    await Promise.all(workers);

    meta.downloadedSegments = parsed.segments.length;
    meta.progress = 1;
    meta.status = 'done';
    meta.updatedAt = formatNow();
    this.emitMeta(meta, true);
    await this.persistMeta(meta);
  }
}

export const DownloadCacheService = new DownloadCacheServiceCore();
