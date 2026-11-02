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
