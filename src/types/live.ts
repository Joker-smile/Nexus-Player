export interface LiveChannel {
  id: number;
  name: string;
  codec?: string;
  ok?: number;
  logo: string;
  intro?: string;
  category: LiveCategory;
  playUrl?: string;
  sigTtl?: number;
  expiresAt?: number; // Unix timestamp in seconds
  cachedAt?: number;  // timestamp in ms
  /** 频道来源标识：hdrip = hd.rip 主源，其余为备用 m3u 源 */
  sourceId?: string;
  /** 来源展示名（如 hd.rip / 香港 / 台湾） */
  sourceLabel?: string;
  /** 同名频道的备用直链（主源播放失败时按序切换） */
  backupUrls?: string[];
}

export type LiveCategory = 
  | '全部'
  | '港澳台'
  | '台湾精选'
  | '新闻资讯'
  | '影视综合'
  | '体育赛事'
  | '少儿动画'
  | '纪录探索'
  | '新马东南亚'
  | '国际欧美'
  | '备用源';
