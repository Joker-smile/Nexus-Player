import { beforeEach, describe, expect, it, vi } from 'vitest';

function installMockLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const mock = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mock);
  return store;
}

describe('SearchHistoryService', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('记录搜索历史：去重、忽略大小写、最近搜索置顶', async () => {
    installMockLocalStorage();
    const { SearchHistoryService } = await import('../searchHistoryService');

    SearchHistoryService.add('  三体  ');
    SearchHistoryService.add('狂飙');
    SearchHistoryService.add('三体');
    SearchHistoryService.add('THE Matrix');
    SearchHistoryService.add('the matrix');

    expect(SearchHistoryService.getHistory()).toEqual(['the matrix', '三体', '狂飙']);
  });

  it('忽略空白关键词，并限制最大历史条数', async () => {
    installMockLocalStorage();
    const { SearchHistoryService } = await import('../searchHistoryService');

    SearchHistoryService.add('   ');
    for (let i = 0; i < 25; i++) {
      SearchHistoryService.add(`关键词${i}`);
    }

    const history = SearchHistoryService.getHistory();
    expect(history).toHaveLength(20);
    expect(history[0]).toBe('关键词24');
    expect(history[19]).toBe('关键词5');
  });

  it('支持删除单条与清空全部历史', async () => {
    installMockLocalStorage();
    const { SearchHistoryService } = await import('../searchHistoryService');

    SearchHistoryService.add('庆余年');
    SearchHistoryService.add('流浪地球');

    expect(SearchHistoryService.remove('庆余年')).toEqual(['流浪地球']);
    SearchHistoryService.clear();
    expect(SearchHistoryService.getHistory()).toEqual([]);
  });

  it('读取历史时自动清理脏数据并去重', async () => {
    installMockLocalStorage({
      NEXUS_SEARCH_HISTORY_V1: JSON.stringify([' 三体 ', '三体', '', 123, '狂飙']),
    });
    const { SearchHistoryService } = await import('../searchHistoryService');

    expect(SearchHistoryService.getHistory()).toEqual(['三体', '狂飙']);
  });
});
