import type { LiveChannel } from '../types/live';
import { normalizeTitle } from './text';

/** M3U 播放列表条目（解析 #EXTINF 元数据 + 播放地址） */
export interface M3UEntry {
  name: string;
  url: string;
  logo?: string;
  group?: string;
}

/**
 * 判断是否为 HLS 流地址（.m3u8，允许携带查询参数）。
 * 过滤 mp4/YouTube 等无法走 Hls.js 管线的源。
 */
export function isHlsStreamUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (/youtube\.com|youtu\.be/i.test(url)) return false;
  const path = url.split('?')[0].split('#')[0];
  return /\.m3u8$/i.test(path) || /\.ts$/i.test(path);
}

/**
 * 解析 M3U/M3U8 播放列表文本。
 * 支持 `#EXTINF:-1 tvg-logo=".." group-title="..",频道名` 换行接 URL 的标准格式，
 * 兼容 CRLF 与多余空行。仅保留可播放的 HLS 流。
 */
export function parseM3U(text: string): M3UEntry[] {
  if (!text || !text.includes('#EXTINF')) return [];

  const lines = text.split(/\r?\n/);
  const result: M3UEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF')) continue;
    // 地域限制频道在境外必然 403/超时，直接跳过：
    // iptv-org 用 [Geo-blocked] 标注，Free-TV 用 Ⓖ 标注
    if (line.includes('[Geo-blocked]') || line.includes('Ⓖ')) continue;

    // 名称在最后一个「引号外」的逗号之后：
    // 部分源带 http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) ..."，
    // 属性值内部含逗号，简单的 indexOf(',') 会把台名截断。
    let commaIdx = -1;
    let inQuotes = false;
    for (let k = 0; k < line.length; k++) {
      const ch = line[k];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === ',' && !inQuotes) commaIdx = k;
    }
    const meta = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
    const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
    if (!name) continue;

    const logoMatch = meta.match(/tvg-logo="([^"]*)"/);
    const groupMatch = meta.match(/group-title="([^"]*)"/);

    // 向下寻找紧随的 URL 行
    let url = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) {
        // #EXTVLCOPT 等附属行，跳过后继续找 URL
        continue;
      }
      url = next;
      break;
    }

    if (!isHlsStreamUrl(url)) continue;

    result.push({
      name: cleanChannelName(name),
      url,
      logo: logoMatch ? logoMatch[1] : undefined,
      group: groupMatch ? groupMatch[1] : undefined,
    });
  }

  return result;
}

/** 去掉频道名里的画质/标注噪音，如 "CTS (1080p) [Geo-blocked]" → "CTS" */
export function cleanChannelName(raw: string): string {
  return raw
    .replace(/\((?:\d{3,4}[pi])\)/gi, '')      // (1080p) (576i)
    .replace(/\[(?:[^\]]{0,24})\]/g, '')        // [Geo-blocked] [Not 24/7]
    .replace(/[ⒼⓈⓎ]/g, '')                     // Free-TV 的 GeoIP / SD / YouTube 标记
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * 备用源频道中文名映射。
 * iptv-org 港澳台列表使用英文台名，这里按台名归一化键翻译为中文；
 * 未收录的台名保持原文。
 */
const ZH_CHANNEL_NAMES: Record<string, string> = {
  // 香港
  'asiandrama': '亚洲剧集',
  'bstv(hongkong)': 'BSTV 香港',
  'celestialmovies': '天映频道',
  'goldenjade': '黄金翡翠台',
  'hongkonginternationalbusinesschannel': '香港国际财经台',
  'hoyinfotainment': 'HOY 资讯台',
  'hoytv': 'HOY TV',
  'jade': '翡翠台',
  'tvbjade': '翡翠台',
  'pearl': '明珠台',
  'tvbpearl': '明珠台',
  'tvbnews': '无线新闻台',
  'meiahmoviechannel': '美亚电影台',
  'petclubtv': '宠物俱乐部',
  'phoenixchinesechannel': '凤凰卫视中文台',
  'phoenixinfonewschannel': '凤凰卫视资讯台',
  'rthktv31': '港台电视31',
  'rthktv32': '港台电视32',
  'rthktv33': '港台电视33',
  'rthktv34': '港台电视34',
  'rthktv35': '港台电视35',
  'viutv': 'ViuTV',
  'viutv99': 'ViuTV',
  // 台湾
  'animaxasiataiwan': 'Animax 台湾',
  'axnasiataiwan': 'AXN 台湾',
  'beautifullifetv': '美丽人生台',
  'cgntvchinese': 'CGNTV 中文台',
  'cinemaxasiataiwan': 'Cinemax 台湾',
  'ctivariety': '中天综合台',
  'cts': '华视主频',
  'ctsnews': '华视新闻',
  'daai1': '大爱一台',
  'daai2': '大爱二台',
  'dalitv': '大立电视',
  'discoveryasiataiwan': 'Discovery 亚洲台湾',
  'ebcfinancialnews': '东森财经新闻',
  'ebcforeignmovie': '东森洋片台',
  'ebcnews': '东森新闻台',
  'ftv(taiwan)': '民视无线台',
  'ftv': '民视无线台',
  'ftvone': '民视第一台',
  'good2': '好消息2台',
  'goodtv(taiwan)': '好消息电视台',
  'hakkatv': '客家电视台',
  'hboasiataiwan': 'HBO 亚洲台湾',
  'indigenoustv': '原住民族电视台',
  'motv': 'MOMO 购物台',
  'ntdtvasiapacific': '新唐人亚太台',
  'pts3': '公视三台',
  'setnews': '三立新闻台',
  'sjtv': '世界卫视',
  'suprememastertv': '无上师电视台',
  'taiwanindigenoustv': '台湾原住民族电视台',
  'ttv': '台视主频',
  'ttvnews': '台视新闻',
  'tvbsnews': 'TVBS 新闻台',
  'tvbsasia': 'TVBS Asia',
  'wxtv': '唯心电视台',
  // 澳门
  'canalmacau': '澳门电视台',
  'lotustv': '莲花卫视',
  'tdmentertainment': '澳视娱乐台',
  'tdminformation': '澳视资讯台',
  'tdmoumun': '澳视澳门台',
  'tdmsports': '澳视体育台',
  'tdmmacausatellite': '澳视卫星台',
  // 日本（iptv-org）
  'cgntvjapan': 'CGNTV 日本',
  'gstv': 'GSTV 购物',
  'mnbworld': 'MNB 世界频道',
  'nhkgeneraltvjojgdtv': 'NHK 综合台',
  'nippontv': '日本电视台',
  'qvc': 'QVC 购物',
  'qvc(japan)': 'QVC 购物',
  'shopchannel': '购物频道',
  'tvtokyo': '东京电视台',
  'weathernews': '气象新闻台',
  // 日本（Free-TV 日文台名）
  'nhk総合(東京)': 'NHK 综合台',
  '日本テレビ': '日本电视台',
  'テレビ朝日': '朝日电视台',
  'tbsテレビ': 'TBS 电视台',
  'テレビ東京': '东京电视台',
  'フジテレビ': '富士电视台',
  'ショップチャンネル': '购物频道',
  'nhkworldjapan': 'NHK 世界频道',
  'ウェザーニュースlive': '气象新闻台',
  'tokyomxチャンネル': 'TOKYO MX',
  '日テレnews': '日本电视台新闻',
  'fnnプライムオンライン': '富士新闻网',
  'mbsニュース': '每日放送新闻',
  // 韩国
  'abn': 'ABN 安东放送',
  'arirang': '阿里郎电视台',
  'arirangtv': '阿里郎电视台',
  'arirangtvhd': '阿里郎电视台 HD',
  'arirangradio': '阿里郎电台',
  'bbstv(southkorea)': 'BBS 佛教电视台',
  'btntv(southkorea)': 'BTN 佛教电视台',
  'cjbtv': 'CJB 清州电视台',
  'cjonstyle': 'CJ OnStyle 购物',
  'cjonstyle+': 'CJ OnStyle+ 购物',
  'ebs1': 'EBS 1 教育台',
  'ebs1tv': 'EBS 1 教育台',
  'ebs2': 'EBS 2 教育台',
  'ebs2tv': 'EBS 2 教育台',
  'ebsenglish': 'EBS 英语台',
  'ebskids': 'EBS 少儿台',
  'ebsplus1': 'EBS Plus 1',
  'ebsplus2': 'EBS Plus 2',
  'fgtv(southkorea)': 'FGTV',
  'g1tv': 'G1 江原电视台',
  'gongyounghomeshopping': '公营家庭购物',
  'goodtv(southkorea)': '好消息电视台（韩国）',
  'gsmyshop': 'GS My Shop 购物',
  'gsshop': 'GS Shop 购物',
  'gugaktv': '国乐电视台',
  'gugbangtv': 'Gugbang TV',
  'home&shopping': 'Home & Shopping 购物',
  'hyundaihomeshopping': '现代家庭购物',
  'hyundaihomeshopping+shop': '现代家庭购物 + Shop',
  'jibstv': 'JIBS 济州电视台',
  'jtvtv': 'JTV 全州电视台',
  'kshopping': 'K 购物',
  'kbctv': 'KBC 光州电视台',
  'kctv': 'KCTV 光州',
  'knntv': 'KNN 釜山电视台',
  'ktv(southkorea)': 'KTV 韩国放送',
  'lottehomeshopping': '乐天家庭购物',
  'lotteonetv': '乐天 OneTV 购物',
  'mbcgyeongnamtv': 'MBC 庆南',
  'mtn': 'MTN 购物',
  'nationalassemblytv': '韩国国会电视台',
  'nbs': 'NBS 电视台',
  'nhtv': 'NHTV 农协电视台',
  'nshomeshopping': 'NS 家庭购物',
  'nsshop+': 'NS Shop+ 购物',
  'obstv': 'OBS 京仁电视台',
  'oun': '韩国放送通信大学',
  'rtv(southkorea)': 'RTV 韩国',
  'rutctv': 'RUTC TV',
  'sbstv': 'SBS 电视台',
  'shinsegaetvshopping': '新世界电视购物',
  'shoppingnt': 'Shopping NT 购物',
  'tbstv': '大邱 TBS',
  'tjbtv': 'TJB 大田电视台',
  'tvchosun': 'TV 朝鲜',
  'tvchosun2': 'TV 朝鲜 2',
  'ubctv': 'UBC 蔚山电视台',
  'wshopping': 'W 购物',
  'ytn': 'YTN 新闻台',
};

/** 英文台名转中文（未收录时原样返回） */
export function translateChannelName(name: string): string {
  const key = name.toLowerCase().replace(/[\s\-_.·]+/g, '');
  return ZH_CHANNEL_NAMES[key] || name;
}

/** 备用直播源配置 */
export interface LiveSourceConfig {
  id: string;
  label: string;
  type: 'hdrip' | 'm3u';
  url?: string;
  /** m3u 源的镜像地址（主地址超时后自动切换） */
  mirror?: string;
}

/** 内置备用源：仅港澳台日韩（iptv-org / Free-TV 按国家分列表，天然不含大陆频道） */
export const BACKUP_LIVE_SOURCES: LiveSourceConfig[] = [
  {
    id: 'iptvorg-hk',
    label: '香港',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/hk.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/hk.m3u',
  },
  {
    id: 'iptvorg-tw',
    label: '台湾',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/tw.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/tw.m3u',
  },
  {
    id: 'iptvorg-mo',
    label: '澳门',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/mo.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/mo.m3u',
  },
  {
    id: 'iptvorg-jp',
    label: '日本',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/jp.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/jp.m3u',
  },
  {
    id: 'freetv-jp',
    label: '日本',
    type: 'm3u',
    // Free-TV 的 raw.githubusercontent 在国内常被阻断，优先走 jsDelivr 镜像
    url: 'https://cdn.jsdelivr.net/gh/Free-TV/IPTV@master/playlists/playlist_japan.m3u8',
    mirror: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_japan.m3u8',
  },
  {
    id: 'iptvorg-kr',
    label: '韩国',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/kr.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/kr.m3u',
  },
  {
    id: 'freetv-kr',
    label: '韩国',
    type: 'm3u',
    url: 'https://cdn.jsdelivr.net/gh/Free-TV/IPTV@master/playlists/playlist_korea.m3u8',
    mirror: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_korea.m3u8',
  },
];

/**
 * 把 M3U 条目转换为直播频道模型。
 * 备用源频道统一归入「备用源」分类（来源地区保留在 sourceLabel/简介中），
 * 台名优先翻译为中文。
 */
export function m3uEntryToChannel(
  entry: M3UEntry,
  source: LiveSourceConfig,
  id: number
): LiveChannel {
  return {
    id,
    name: translateChannelName(entry.name),
    logo: entry.logo || '',
    intro: `备用源 · ${source.label}`,
    category: '备用源',
    playUrl: entry.url,
    sourceId: source.id,
    sourceLabel: source.label,
  };
}

/** 频道名归一化键（跨源去重用） */
function channelKey(name: string): string {
  return normalizeTitle(name);
}

/**
 * 从 m3u8 文本中取出第一条非注释行（变体清单 / 分片地址），
 * 并以 baseUrl 为基准补全相对路径。用于可用性深度探测。
 */
export function firstPlaylistUri(text: string, baseUrl: string): string {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      return new URL(line, baseUrl).toString();
    } catch (e) {
      return '';
    }
  }
  return '';
}

/**
 * 合并主源（hd.rip）与备用源频道：
 * - 主源优先，同名频道保留主源版本，并把备源地址挂为 backupUrls 供单频道容灾
 * - 备源独有的频道追加到列表尾部，各自携带来源标识
 */
export function mergeLiveChannels(
  primary: LiveChannel[],
  backups: { source: LiveSourceConfig; channels: LiveChannel[] }[]
): LiveChannel[] {
  const byKey = new Map<string, LiveChannel>();
  const order: string[] = [];

  for (const ch of primary) {
    const key = channelKey(ch.name);
    if (!key) continue;
    if (!byKey.has(key)) {
      byKey.set(key, { ...ch, backupUrls: [] });
      order.push(key);
    }
  }

  for (const { channels } of backups) {
    for (const ch of channels) {
      const key = channelKey(ch.name);
      if (!key) continue;
      const existing = byKey.get(key);
      if (existing) {
        // 主源同名频道：挂为容灾备份地址
        if (ch.playUrl && !(existing.backupUrls || []).includes(ch.playUrl)) {
          existing.backupUrls = [...(existing.backupUrls || []), ch.playUrl];
        }
      } else {
        byKey.set(key, { ...ch, backupUrls: [] });
        order.push(key);
      }
    }
  }

  return order.map(k => byKey.get(k)!);
}
