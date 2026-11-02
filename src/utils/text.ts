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
