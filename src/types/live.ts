export interface LiveChannel {
  id: number;
  name: string;
  codec?: string;
  ok?: number;
  logo: string;
  intro?: string;
  category: LiveCategory;
  /** 用户配置的 M3U 直播源固定播放地址（http 直连或 tvbus P2P 协议） */
  playUrl?: string;
  /** 同频道备用直链：主线路失败时按顺序尝试 */
  backupUrls?: string[];
  /** 是否为 P2P（tvbus://）频道：需要内置 TVBus 引擎的 Android 客户端播放 */
  isP2p?: boolean;
  /** 频道来源（m3u 用户自定义 M3U 源） */
  sourceId?: string;
  sourceLabel?: string;
  sigTtl?: number;
  expiresAt?: number; // Unix timestamp in seconds
  cachedAt?: number;  // timestamp in ms
}

export type LiveCategory = string;
