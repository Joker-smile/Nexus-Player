const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
};

/**
 * 解码采集站简介里常见的 HTML 实体（&nbsp; &amp; &#39; &#x27; 等）。
 * 采集接口经常把实体原样下发，直接展示会出现 “&nbsp;” 这种乱码文本。
 */
export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return String(input).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, entity: string) => {
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X';
      const code = parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named === undefined ? match : named;
  });
}

/**
 * 清理采集站下发的富文本：去标签、解实体、压缩空白。
 * 用于简介 / 演员 / 导演等纯文本字段。
 */
export function cleanHtmlText(input: string): string {
  return decodeHtmlEntities(String(input || '').replace(/<[^>]+>/g, ' '))
    .replace(/[\u00a0\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 归一化影视标题：去除空白与常见标点，便于跨源去重。
 * 例如 " 哪吒之魔童闹海 " 与 "哪吒之魔童闹海" 视为同一部影片。
 */
export function normalizeTitle(title: string): string {
  return (title || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000·:：\-—_.,，。!！?？'"“”‘’()（）[\]【】《》〈〉]/g, '');
}
