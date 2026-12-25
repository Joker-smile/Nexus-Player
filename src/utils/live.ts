import type { LiveCategory } from '../types/live';

/**
 * 智能分类算法：识别频道名与简介自动归类为 10 大专业分类
 */
export function detectCategory(name: string, intro: string): LiveCategory {
  const text = `${name} ${intro}`.toLowerCase();

  // 1. 少儿动画
  const kidsKeywords = [
    '少儿', '动画', '卡通', 'cartoon', 'nick', 'disney', 'anime', '亲子', '幼幼',
    'yo-yo', 'yoyo', 'kids', 'baby', 'ceria', 'animax', 'boomerang', 'cn '
  ];
  if (kidsKeywords.some(k => text.includes(k))) {
    return '少儿动画';
  }

  // 2. 纪录探索
  const docKeywords = [
    '探索', '地理', '纪实', '纪录', 'discovery', 'national geographic', 'nat geo',
    'history', 'bbc earth', 'animal planet', 'love nature', 'dmax', 'tlc', 'ci频道', 'crime'
  ];
  if (docKeywords.some(k => text.includes(k))) {
    return '纪录探索';
  }

  // 3. 体育赛事
  const sportKeywords = ['体育', '网球', '高球', '足球', '篮球', 'sport', 'arena', 'supersport', 'eurosport', 'spotv', 'golf', 'nba', 'premier'];
  if (sportKeywords.some(k => text.includes(k))) {
    return '体育赛事';
  }

  // 4. 新闻资讯
  const newsKeywords = ['新闻', '资讯', 'news', 'cbs news', 'cnn', 'bbc news', 'france 24', 'al jazeera', '寰宇新闻', '年代新闻'];
  if (newsKeywords.some(k => text.includes(k))) {
    return '新闻资讯';
  }

  // 5. 港澳台 / 台湾精选
  const twKeywords = [
    '台湾', '中视', '华视', '民视', '三立', '东森', 'tvbs', '纬来', '八大', '年代',
    '龙祥', '博斯', '靖天', '公视', '客家', '大爱', '壹电视', '非凡', '台视', '镜电视',
    '国会', '原住民族', 'momo', '风水世家'
  ];
  const hkKeywords = ['香港', 'tvb', '翡翠', 'now', 'viu', '凤凰', '无线', '明珠', '澳亚', '澳门'];

  if (twKeywords.some(k => text.includes(k))) {
    return '台湾精选';
  }
  if (hkKeywords.some(k => text.includes(k))) {
    return '港澳台';
  }

  // 6. 新马东南亚
  const seaKeywords = ['马来西亚', 'astro', 'malaysia', '新加坡', '8tv', 'tv3', 'bernama', 'citra', 'ria', 'oasis', 'warnaa', 'vinmeen', 'qj', 'boo'];
  if (seaKeywords.some(k => text.includes(k))) {
    return '新马东南亚';
  }

  // 7. 国际欧美
  const globalKeywords = ['bbc', 'cbs', 'france', 'arirang', 'nhk', 'kbs', 'sbs', 'dw', 'voa', '欧美', '韩国', '日本', '美国', '英国', 'hgtv'];
  if (globalKeywords.some(k => text.includes(k))) {
    return '国际欧美';
  }

  // 8. 影视综合
  const movieKeywords = ['电影', '影院', 'hbo', '戏剧', '剧场', '影剧', 'cinema', 'action', 'hits', 'fox movies', 'warner', 'axn'];
  if (movieKeywords.some(k => text.includes(k))) {
    return '影视综合';
  }

  return '影视综合';
}

const CHANNEL_NAME_ALIASES: Record<string, string> = {
  tvb翡翠台: '翡翠台',
  tvb翡翠台1080p: '翡翠台',
  翡翠台1080p: '翡翠台',
  翡翠台4k: '翡翠台',
  翡翠台北美版: '翡翠台',
  翡翠台backup: '翡翠台',
  tvb明珠台: '明珠台',
  tvbpearl: '明珠台',
  tvb无线新闻: '无线新闻',
  无线新闻台: '无线新闻',
  无线新闻: '无线新闻',
  凤凰中文高清: '凤凰中文',
  凤凰卫视: '凤凰中文',
  凤凰卫视台: '凤凰中文',
  凤凰资讯高清: '凤凰资讯',
  凤凰资讯台: '凤凰资讯',
  凤凰香港台: '凤凰香港',
  凤凰香港高清: '凤凰香港',
  rthk31: 'rthk31',
  rthktv31: 'rthk31',
  港台电视31: 'rthk31',
  rthk32: 'rthk32',
  rthktv32: 'rthk32',
  港台电视32: 'rthk32',
  澳广视: '澳视澳门',
  viutv1: 'viutv',
  viutv: 'viutv',
  viu6: 'viutv6',
  viutvsix: 'viutv6',
  'viutv6': 'viutv6',
  j2: 'tvbplus',
  tvbplus: 'tvbplus',
  tvb无线星河: 'tvb星河',
  无线星河: 'tvb星河',
  tvb星河: 'tvb星河',
  千禧经典台: '千禧经典',
  tvb千禧经典: '千禧经典',
  八大戏剧台: '八大戏剧',
  东森洋片台: '东森洋片',
  非凡新闻台: '非凡新闻',
  hoy资讯台: 'hoy资讯',
  now新闻台: 'now新闻',
  香港now新闻台: 'now新闻',
  香港hoy资讯台: 'hoy资讯',
  有线新闻台: '有线新闻',
  有线电视新闻: '有线新闻',
  tw台视新闻: '台视新闻',
  台视hd: '台视',
};

const TRADITIONAL_CHAR_MAP: Record<string, string> = {
  臺: '台',
  視: '视',
  頻: '频',
  訊: '讯',
  無: '无',
  綫: '线',
  線: '线',
  東: '东',
  國: '国',
  際: '际',
  語: '语',
  樂: '乐',
  劇: '剧',
  綜: '综',
  藝: '艺',
  經: '经',
  財: '财',
  灣: '湾',
  華: '华',
  鳳: '凤',
  衛: '卫',
  聞: '闻',
  體: '体',
  與: '与',
};

function foldTraditionalChars(value: string): string {
  return String(value || '').replace(/[臺視頻訊無綫線東國際語樂劇綜藝經財灣華鳳衛聞體與]/g, ch => TRADITIONAL_CHAR_MAP[ch] || ch);
}

/** 频道去重/合并用的稳定键：去掉空白、备用标记，并归一常见台名写法 */
export function normalizeLiveChannelKey(name: string): string {
  const compact = foldTraditionalChars(name)
    .replace(/（备用）|\(备用\)|backup/gi, '')
    .replace(/[\[\]【】]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
  return CHANNEL_NAME_ALIASES[compact] || compact;
}

const TAIWAN_NAME_RE = /中视|华视|民视|三立|东森|tvbs|纬来|八大|年代|公视|客家|大爱|非凡|台视|镜电视|人间卫视|寰宇|中天|龙祥|博斯|靖天|靖洋|momo|国会/i;
const HK_MACAU_NAME_RE = /香港|澳门|tvb|翡翠|明珠|凤凰|无线|viu|hoy|rthk|港台|澳视|有线新闻|now新闻/i;

/** 港澳台补充源只收香港/澳门/台湾/凤凰分组，避免把综合列表整表灌进来 */
export function mapHkTwSupplementCategory(group: string, name: string): string {
  const text = `${group} ${name}`;
  if (/台湾|台灣|taiwan|litv|四季台/i.test(text) || TAIWAN_NAME_RE.test(name)) return '台湾精选';
  if (/香港|澳门|澳門|凤凰|鳳凰|港澳|hong\s*kong|macau|macao|tvb|翡翠|明珠|rthk|港台|hoy|viu|now\s*tv|有线/i.test(text) || HK_MACAU_NAME_RE.test(name)) {
    return '港澳台';
  }
  return '';
}

const PREFERRED_LIVE_HOST_RE = /hrtv\.118138\.xyz|tdm\.com\.mo|cloudfront\.net|indevs\.in/i;
const STABLE_LIVE_HOST_RE = /jdshipin\.com|163189\.xyz|hidns\.vip|qd\.je|metvbox\.stream|cc\.cd|yang-1989\.xyz|rthk\.hk|akamaized\.net/i;
const WEAK_LIVE_HOST_RE = /38\.64\.72\.148|50\.7\.38\.210|31\.43\.191\.125|douyincdn\.com|kkitv\.itv888\.vip|rihou\.cc|ktpremium\.world/i;

/** 数字越小越优先：应用内已验证可播的线路靠前，偏慢代理随后，纯音频和长期失效靠后 */
export function liveStreamUrlPriority(url: string): number {
  const raw = String(url || '');
  if (/_audio\.m3u8(?:[?#]|$)/i.test(raw)) return 4;
  if (PREFERRED_LIVE_HOST_RE.test(raw)) return 0;
  if (STABLE_LIVE_HOST_RE.test(raw)) return 1;
  if (/\/tsfile\/live\//i.test(raw)) return 3;
  if (WEAK_LIVE_HOST_RE.test(raw)) return 5;
  return 2;
}

export function rankLiveStreamUrls(urls: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of urls) {
    const url = String(item || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    list.push(url);
  }
  return list
    .map((url, index) => ({ url, index, priority: liveStreamUrlPriority(url) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(item => item.url);
}
