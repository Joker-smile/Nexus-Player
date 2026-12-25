import { describe, expect, it } from 'vitest';
import type { VideoDetail } from '../../types/video';
import { clampScrollTop, getRelatedVideos } from '../recommend';

const makeVideo = (id: string, type: string, area = '', title = `片名${id}`): VideoDetail => ({
  id,
  title,
  cover: `https://example.com/${id}.jpg`,
  type,
  year: '2026',
  area,
  actor: '',
  director: '',
  desc: '',
  remarks: '',
  updateTime: '',
  lines: [],
});

describe('getRelatedVideos', () => {
  it('excludes current video and prioritizes matching type and area', () => {
    const current = makeVideo('1', '国产剧', '中国大陆');
    const catalog = [
      current,
      makeVideo('2', '动作片', '美国'),
      makeVideo('3', '国产剧', '中国大陆'),
      makeVideo('4', '欧美剧', '美国'),
      makeVideo('5', '港台剧', '香港'),
    ];

    const result = getRelatedVideos(current, catalog, 3);
    expect(result.map(v => v.id)).toEqual(['3', '5', '4']);
  });

  it('fills remaining slots with other catalog items when type matches are fewer than limit', () => {
    const current = makeVideo('1', '纪录片', '英国');
    const catalog = [
      current,
      makeVideo('2', '动作片', '美国'),
      makeVideo('3', '喜剧片', '香港'),
    ];
    const result = getRelatedVideos(current, catalog, 4);
    expect(result.map(v => v.id)).toEqual(['2', '3']);
  });

  it('returns empty array when currentVideo is null', () => {
    expect(getRelatedVideos(null, [makeVideo('1', '动作片')])).toEqual([]);
  });
});

describe('clampScrollTop', () => {
  it('normalizes negative and non-finite scroll positions to 0', () => {
    expect(clampScrollTop(-20)).toBe(0);
    expect(clampScrollTop(Number.NaN)).toBe(0);
    expect(clampScrollTop(420.6)).toBe(421);
  });
});
