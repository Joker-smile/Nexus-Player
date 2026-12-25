import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDate, formatTime } from '../time';
import { normalizeTitle, cleanHtmlText, decodeHtmlEntities } from '../text';
import { detectCategory } from '../live';

afterEach(() => {
  vi.useRealTimers();
});

describe('formatTime', () => {
  it('格式化分秒与小时', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(-1)).toBe('00:00');
    expect(formatTime(65)).toBe('01:05');
    expect(formatTime(3661)).toBe('01:01:01');
  });
});

describe('formatDate', () => {
  it('输出相对时间', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00'));

    expect(formatDate(Date.now() - 30 * 1000)).toBe('刚刚');
    expect(formatDate(Date.now() - 2 * 60 * 1000)).toBe('2分钟前');
    expect(formatDate(Date.now() - 3 * 60 * 60 * 1000)).toBe('3小时前');
    expect(formatDate(new Date('2025-12-25T08:09:00').getTime())).toBe('12-25 08:09');
  });
});

describe('normalizeTitle', () => {
  it('去除空白、标点并统一大小写', () => {
    expect(normalizeTitle('  哪吒 之 魔童闹海 ')).toBe('哪吒之魔童闹海');
    expect(normalizeTitle('The  Matrix!')).toBe('thematrix');
    expect(normalizeTitle('《流浪地球2》')).toBe('流浪地球2');
  });
});

describe('HTML 文本清理', () => {
  it('解码常见命名实体与数字实体', () => {
    expect(decodeHtmlEntities('A&nbsp;B &amp; C &#39;D&#x27;')).toBe("A B & C 'D'");
  });

  it('去标签、解实体并压缩空白', () => {
    expect(cleanHtmlText('<p>简介&nbsp;内容</p><br/>  第二段  ')).toBe('简介 内容 第二段');
    expect(cleanHtmlText('')).toBe('');
  });
});

describe('detectCategory', () => {
  it('识别常见频道分类', () => {
    expect(detectCategory('CCTV-5 体育', '')).toBe('体育赛事');
    expect(detectCategory('凤凰卫视中文台', '')).toBe('港澳台');
    expect(detectCategory('Discovery Channel', '')).toBe('纪录探索');
    expect(detectCategory('HBO 电影', '')).toBe('影视综合');
    expect(detectCategory('CCTV-1 综合', '')).toBe('影视综合');
  });

  it('优先匹配少儿与新闻关键词', () => {
    expect(detectCategory('Disney Junior', '')).toBe('少儿动画');
    expect(detectCategory('CNN News', '')).toBe('新闻资讯');
  });
});
