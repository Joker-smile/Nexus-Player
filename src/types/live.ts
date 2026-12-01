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
}

export type LiveCategory =
  | '全部'
  | '⭐ 常看'
  | '港澳台'
  | '台湾精选'
  | '新闻资讯'
  | '影视综合'
  | '体育赛事'
  | '少儿动画'
  | '纪录探索'
  | '新马东南亚'
  | '国际欧美';
