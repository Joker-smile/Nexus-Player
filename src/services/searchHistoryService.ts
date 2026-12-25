const SEARCH_HISTORY_KEY = 'NEXUS_SEARCH_HISTORY_V1';
const MAX_SEARCH_HISTORY = 20;

let historyCache: string[] | null = null;

function normalizeKeyword(keyword: string): string {
  return String(keyword || '').replace(/\s+/g, ' ').trim();
}

function readHistory(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    parsed.forEach(item => {
      const text = normalizeKeyword(typeof item === 'string' ? item : '');
      const key = text.toLowerCase();
      if (!text || seen.has(key)) return;
      seen.add(key);
      result.push(text);
    });
    return result.slice(0, MAX_SEARCH_HISTORY);
  } catch (e) {
    console.warn('[搜索历史] 读取失败:', e);
    return [];
  }
}

function writeHistory(list: string[]): void {
  historyCache = list;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list));
  } catch (e) {
    console.warn('[搜索历史] 写入失败:', e);
  }
}

/**
 * 搜索历史管理：最近搜索置顶、忽略大小写去重、限制最大条数。
 */
export class SearchHistoryService {
  static getHistory(): string[] {
    if (historyCache === null) {
      historyCache = readHistory();
    }
    return [...historyCache];
  }

  static add(keyword: string): string[] {
    const text = normalizeKeyword(keyword);
    if (!text) return this.getHistory();
    const lower = text.toLowerCase();
    const list = this.getHistory().filter(item => item.toLowerCase() !== lower);
    list.unshift(text);
    if (list.length > MAX_SEARCH_HISTORY) {
      list.length = MAX_SEARCH_HISTORY;
    }
    writeHistory(list);
    return [...list];
  }

  static remove(keyword: string): string[] {
    const lower = normalizeKeyword(keyword).toLowerCase();
    const list = this.getHistory().filter(item => item.toLowerCase() !== lower);
    writeHistory(list);
    return [...list];
  }

  static clear(): void {
    writeHistory([]);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(SEARCH_HISTORY_KEY);
      } catch (e) {}
    }
  }
}
