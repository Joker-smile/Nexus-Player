export interface M3UEntry {
  name: string;
  url: string;
  logo?: string;
  group?: string;
  /** tvbus:// 协议的 P2P 频道，需要内置 TVBus 引擎的客户端才能播放 */
  isP2p?: boolean;
}

function parseAttributes(meta: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(meta)) !== null) {
    const key = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = value.trim();
  }
  return attrs;
}

function findNameSeparator(line: string): number {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ',') return i;
  }
  return -1;
}

/** 清理 M3U 频道名中的多余空白与控制字符 */
export function cleanM3uChannelName(raw: string): string {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(String(value || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 是否为 P2P（tvbus://）频道地址 */
export function isTvBusUrl(value: string): boolean {
  return /^tvbus:\/\//i.test(String(value || '').trim());
}

/** 频道播放地址有效性：http(s) 直连或 tvbus P2P 协议 */
export function isValidStreamUrl(value: string): boolean {
  const raw = String(value || '').trim();
  return isTvBusUrl(raw) || isValidHttpUrl(raw);
}

/**
 * 实测会返回占位片/错台内容的线路：同一地址或同一占位分片被多个频道共用。
 * 这类地址即使 HTTP 200 也不能当作可播源。
 */
export function isDummyLiveStreamUrl(value: string): boolean {
  const raw = String(value || '').trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return (
      host === '4gtv.cnlive.club' ||
      host.endsWith('.cnlive.club') ||
      host === 'tv123.cc.cd' ||
      host.endsWith('.tv123.cc.cd') ||
      host === 'iptv.4666888.xyz'
    );
  } catch {
    return false;
  }
}

/**
 * 解析 M3U/M3U8 播放列表文本。
 * 支持标准 `#EXTINF:-1 tvg-logo="..." group-title="...",频道名` 后接流地址的格式，
 * 兼容 CRLF/BOM、引号属性内的逗号、#EXTVLCOPT 等附属行以及相对流地址。
 */
export function parseM3U(text: string, baseUrl?: string): M3UEntry[] {
  if (!text || !text.includes('#EXTINF')) return [];

  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const result: M3UEntry[] = [];
  let pendingGroup = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.toUpperCase().startsWith('#EXTGRP:')) {
      pendingGroup = cleanM3uChannelName(line.slice(8));
      continue;
    }
    if (!line.startsWith('#EXTINF')) continue;

    const commaIdx = findNameSeparator(line);
    const meta = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
    const attrs = parseAttributes(meta);
    const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1) : (attrs['tvg-name'] || '');
    const name = cleanM3uChannelName(rawName);
    if (!name) {
      pendingGroup = '';
      continue;
    }

    const rawUrls: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      // 当前条目缺少地址时，不要误吞下一条目的元数据/地址
      if (next.startsWith('#EXTINF')) break;
      if (next.toUpperCase().startsWith('#EXTBACKUP:')) {
        const backup = next.slice(next.indexOf(':') + 1).trim().split('|')[0].trim();
        if (backup) rawUrls.push(backup);
        continue;
      }
      if (next.startsWith('#')) continue;
      rawUrls.push(next.split('|')[0].trim());
    }
    if (rawUrls.length === 0) continue;

    const logo = attrs['tvg-logo'] || undefined;
    const group = attrs['group-title']
      ? cleanM3uChannelName(attrs['group-title'])
      : (pendingGroup || undefined);
    pendingGroup = '';

    for (const rawUrl of rawUrls) {
      let resolvedUrl = '';
      try {
        resolvedUrl = baseUrl && !isTvBusUrl(rawUrl)
          ? new URL(rawUrl, baseUrl).toString()
          : new URL(rawUrl).toString();
      } catch {
        continue;
      }
      if (!isValidStreamUrl(resolvedUrl)) continue;
      if (isDummyLiveStreamUrl(resolvedUrl)) continue;
      if (/youtube\.com|youtu\.be/i.test(resolvedUrl)) continue;

      result.push({
        name,
        url: resolvedUrl,
        logo,
        group,
        isP2p: isTvBusUrl(resolvedUrl) || undefined,
      });
    }
  }

  return result;
}
