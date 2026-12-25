import { describe, expect, it } from 'vitest';
import { buildSearchSuggestions, splitHighlight } from '../searchSuggestions';

describe('buildSearchSuggestions', () => {
  it('输入为空时展示搜索历史与接口传入的热门词', () => {
    const result = buildSearchSuggestions({
      keyword: '',
      history: ['三体', '狂飙'],
      hotKeywords: [
        { keyword: '动态热词A', badge: '剧集' },
        { keyword: '动态热词B', badge: '电影' },
      ],
      limit: 4,
    });

    expect(result.map(item => item.text)).toEqual(['三体', '狂飙', '动态热词A', '动态热词B']);
    expect(result[0].kind).toBe('history');
    expect(result[2].kind).toBe('hot');
    expect(result[2].badge).toBe('剧集');
  });

  it('未传入热门词时不展示任何写死的热门词', () => {
    const result = buildSearchSuggestions({ keyword: '', history: [] });
    expect(result).toEqual([]);
  });

  it('输入非空时优先展示片库命中并附带类型角标，最后追加精确搜索入口', () => {
    const result = buildSearchSuggestions({
      keyword: '仙',
      history: ['仙逆', '三体'],
      videos: [
        { title: '仙逆剧场版 弑仙之战', type: '动漫' },
        { title: '仙剑奇侠传三', type: '连续剧' },
        { title: '三体', type: '连续剧' },
      ],
      hotKeywords: [{ keyword: '仙逆', badge: '动漫' }],
      limit: 6,
    });

    const texts = result.map(item => item.text);
    expect(texts).toContain('仙逆');
    expect(texts).toContain('仙剑奇侠传三');
    expect(texts).toContain('仙逆剧场版 弑仙之战');
    expect(result.some(item => item.text === '三体')).toBe(false);
    expect(result[result.length - 1]).toEqual({ text: '仙', kind: 'search' });

    const anime = result.find(item => item.text === '仙逆剧场版 弑仙之战');
    expect(anime?.badge).toBe('动漫');
    expect(anime?.kind).toBe('video');

    // 去重：片库、历史、热门中的「仙逆」只出现一次
    expect(texts.filter(text => text === '仙逆')).toHaveLength(1);
  });

  it('远端实时联想结果优先展示并附带类型角标', () => {
    const result = buildSearchSuggestions({
      keyword: '图',
      remoteVideos: [
        { title: '图书馆员 第一季', type: '欧美剧' },
        { title: '图腾', type: '电影' },
      ],
      videos: [{ title: '图兰朵', type: '电影' }],
      limit: 5,
    });

    expect(result.slice(0, 3).map(item => item.text)).toEqual([
      '图书馆员 第一季',
      '图腾',
      '图兰朵',
    ]);
    expect(result[0].badge).toBe('欧美剧');
    expect(result[result.length - 1]).toEqual({ text: '图', kind: 'search' });
  });

  it('没有任何命中时仍返回精确搜索入口', () => {
    const result = buildSearchSuggestions({
      keyword: '不存在的片名',
      history: [],
      videos: [],
      hotKeywords: [],
      limit: 8,
    });
    expect(result).toEqual([{ text: '不存在的片名', kind: 'search' }]);
  });
});

describe('splitHighlight', () => {
  it('按关键词忽略大小写拆分高亮片段', () => {
    expect(splitHighlight('仙逆剧场版 弑仙之战', '仙')).toEqual([
      { text: '仙', match: true },
      { text: '逆剧场版 弑', match: false },
      { text: '仙', match: true },
      { text: '之战', match: false },
    ]);
    expect(splitHighlight('The Matrix', 'matrix')).toEqual([
      { text: 'The ', match: false },
      { text: 'Matrix', match: true },
    ]);
  });

  it('空关键词返回完整非高亮片段', () => {
    expect(splitHighlight('三体', '')).toEqual([{ text: '三体', match: false }]);
  });
});
