export type SearchSuggestionKind = 'video' | 'history' | 'hot' | 'search';

export interface SearchSuggestion {
  text: string;
  badge?: string;
  kind: SearchSuggestionKind;
}

export interface HotSearchKeyword {
  keyword: string;
  badge?: string;
}

/** 内置热门搜索词：在用户暂无历史、本地片库未命中时提供动态提示 */
export const HOT_SEARCH_KEYWORDS: HotSearchKeyword[] = [
  { keyword: '庆余年', badge: '剧集' },
  { keyword: '流浪地球', badge: '电影' },
  { keyword: '哪吒', badge: '电影' },
  { keyword: '三体', badge: '剧集' },
  { keyword: '狂飙', badge: '剧集' },
  { keyword: '繁花', badge: '剧集' },
  { keyword: '仙逆', badge: '动漫' },
  { keyword: '斗破苍穹', badge: '动漫' },
  { keyword: '热辣滚烫', badge: '电影' },
  { keyword: '飞驰人生', badge: '电影' },
  { keyword: '纪录片', badge: '纪录' },
  { keyword: '综艺', badge: '综艺' },
];

export interface SuggestionVideo {
  title: string;
  type?: string;
}

export interface BuildSuggestionsParams {
  keyword: string;
  history?: string[];
  /** 本地片库（按关键词过滤） */
  videos?: SuggestionVideo[];
  /** 远端采集站实时联想结果（已按关键词检索，不再二次过滤） */
  remoteVideos?: SuggestionVideo[];
  hotKeywords?: HotSearchKeyword[];
  limit?: number;
}

function normalizeInput(keyword: string): string {
  return String(keyword || '').trim();
}

function normalizeKey(text: string): string {
  return text.trim().toLowerCase();
}

/**
 * 根据输入关键词动态生成搜索提示：
 * - 输入为空：展示搜索历史 + 热门搜索
 * - 输入非空：展示本地片库命中（带类型角标）、历史命中、热门词命中，并附带精确搜索入口
 */
export function buildSearchSuggestions(params: BuildSuggestionsParams): SearchSuggestion[] {
  const keyword = normalizeInput(params.keyword);
  const history = params.history || [];
  const videos = params.videos || [];
  const remoteVideos = params.remoteVideos || [];
  const hotKeywords = params.hotKeywords || HOT_SEARCH_KEYWORDS;
  const limit = Math.max(1, params.limit ?? 8);
  const seen = new Set<string>();
  const result: SearchSuggestion[] = [];

  const push = (item: SearchSuggestion) => {
    const key = normalizeKey(item.text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(item);
  };

  if (!keyword) {
    history.slice(0, limit).forEach(text => push({ text, kind: 'history', badge: '历史' }));
    if (result.length < limit) {
      hotKeywords.forEach(item => {
        if (result.length >= limit) return;
        push({ text: item.keyword, kind: 'hot', badge: item.badge || '热门' });
      });
    }
    return result;
  }

  const lower = keyword.toLowerCase();
  const matchLimit = Math.max(1, limit - 1);

  // 1. 远端采集站实时联想结果优先展示（支持任意关键词，带类型角标）
  for (const video of remoteVideos) {
    if (result.length >= matchLimit) break;
    const title = normalizeInput(video?.title || '');
    if (!title) continue;
    push({ text: title, kind: 'video', badge: video.type || '影视' });
  }

  // 2. 当前片库 / 已缓存片库标题命中（最贴近用户当前可播放的内容）
  const matchedVideos = videos
    .filter(video => video && normalizeKey(video.title).includes(lower))
    .sort((a, b) => {
      const aStarts = normalizeKey(a.title).startsWith(lower) ? 0 : 1;
      const bStarts = normalizeKey(b.title).startsWith(lower) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.title.length - b.title.length;
    });
  for (const video of matchedVideos) {
    if (result.length >= matchLimit) break;
    const title = normalizeInput(video.title);
    if (!title) continue;
    push({ text: title, kind: 'video', badge: video.type || '影视' });
  }

  // 3. 搜索历史命中
  for (const text of history) {
    if (result.length >= matchLimit) break;
    if (text.toLowerCase().includes(lower)) {
      push({ text, kind: 'history', badge: '历史' });
    }
  }

  // 4. 热门搜索词命中
  for (const item of hotKeywords) {
    if (result.length >= matchLimit) break;
    if (item.keyword.toLowerCase().includes(lower)) {
      push({ text: item.keyword, kind: 'hot', badge: item.badge || '热门' });
    }
  }

  // 5. 始终提供按当前输入精确搜索的入口
  result.push({ text: keyword, kind: 'search' });

  return result;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/** 将文本按关键词拆分为高亮片段（忽略大小写），用于提示列表中的橙色命中高亮 */
export function splitHighlight(text: string, keyword: string): HighlightSegment[] {
  const source = String(text || '');
  const query = normalizeInput(keyword);
  if (!query) return [{ text: source, match: false }];
  const lowerSource = source.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let idx = lowerSource.indexOf(lowerQuery);
  while (idx !== -1) {
    if (idx > cursor) {
      segments.push({ text: source.slice(cursor, idx), match: false });
    }
    segments.push({ text: source.slice(idx, idx + query.length), match: true });
    cursor = idx + query.length;
    idx = lowerSource.indexOf(lowerQuery, cursor);
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }
  if (segments.length === 0) {
    segments.push({ text: source, match: false });
  }
  return segments;
}
