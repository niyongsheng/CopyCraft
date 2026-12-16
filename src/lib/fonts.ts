export interface FontDef {
  id: string;
  label: string;
  group: '中文' | '英文';
  stack: string;
}

function quoteFamily(name: string): string {
  return `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const CN_SERIF_FALLBACK = [
  'Kaiti SC',
  'STKaiti',
  'KaiTi',
  '楷体',
  'Songti SC',
  'SimSun',
  '宋体',
];

const CN_FALLBACK = `${CN_SERIF_FALLBACK.map(quoteFamily).join(', ')}, serif`;

/**
 * Chinese font stack: macOS families first, then their closest Windows
 * equivalents (both English and localized names so either locale resolves).
 */
const cn = (families: string[], fallback: string[] = CN_SERIF_FALLBACK) =>
  `${[...new Set([...families, ...fallback])].map(quoteFamily).join(', ')}, serif`;

export const FONTS: FontDef[] = [
  { id: 'kaiti', label: '楷体', group: '中文', stack: cn(['Kaiti SC']) },
  {
    id: 'xingkai',
    label: '行楷',
    group: '中文',
    stack: cn(['Xingkai SC', 'STXingkai', '华文行楷']),
  },
  { id: 'hanzipen', label: '手札体', group: '中文', stack: cn(['HanziPen SC']) },
  { id: 'hannotate', label: '翩翩体', group: '中文', stack: cn(['Hannotate SC']) },
  {
    id: 'weibei',
    label: '魏碑',
    group: '中文',
    stack: cn(['Weibei SC', 'STXinwei', '华文新魏']),
  },
  {
    id: 'libian',
    label: '隶变',
    group: '中文',
    stack: cn(['Libian SC', 'LiSu', '隶书', 'STLiti', '华文隶书']),
  },
  {
    id: 'yuanti',
    label: '圆体',
    group: '中文',
    stack: cn(['Yuanti SC', 'YouYuan', '幼圆']),
  },
  {
    id: 'songti',
    label: '宋体',
    group: '中文',
    stack: cn(
      ['Songti SC', 'SimSun', '宋体'],
      ['Songti SC', 'SimSun', '宋体', 'NSimSun', 'STSong', '华文宋体'],
    ),
  },
  {
    id: 'pingfang',
    label: '黑体',
    group: '中文',
    stack:
      '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "微软雅黑", "SimHei", "黑体", sans-serif',
  },
  {
    id: 'wawati',
    label: '娃娃体',
    group: '中文',
    stack: cn(['Wawati SC', 'YouYuan', '幼圆']),
  },
  {
    id: 'bradley',
    label: '手写体',
    group: '英文',
    stack: '"Bradley Hand", "Snell Roundhand", "Segoe Print", cursive',
  },
  {
    id: 'noteworthy',
    label: '笔记体',
    group: '英文',
    stack: '"Noteworthy", "Comic Sans MS", "Chalkboard SE", cursive',
  },
  {
    id: 'marker',
    label: '马克笔',
    group: '英文',
    stack: '"Marker Felt", "Chalkboard SE", "Segoe Print", cursive',
  },
  {
    id: 'chancery',
    label: '花体',
    group: '英文',
    stack:
      '"Apple Chancery", "Snell Roundhand", "Lucida Handwriting", "Monotype Corsiva", cursive',
  },
];

/**
 * CSS font stack for a picker value.
 *
 * Values other than the built-in ids are a system font family name from the
 * desktop font enumeration.
 */
export function fontStack(id: string): string {
  const font = FONTS.find((f) => f.id === id);
  if (font) return font.stack;

  const family = id.trim();
  return family ? `${quoteFamily(family)}, ${CN_FALLBACK}` : FONTS[0].stack;
}

export const FONT_WEIGHTS = [
  { value: 300, label: 'Light' },
  { value: 400, label: 'Regular' },
  { value: 500, label: 'Medium' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' },
];
