import { abacusViewBox } from './abacus';
import { PAGE_HEIGHT, PAGE_WIDTH, SHEET_BY_ID } from './constants';
import { fontStack } from './fonts';
import type { CharData } from './hanziData';
import { measureText } from './measure';
import { isHan, pinyinOf, uniqueHanChars } from './pinyin';
import { generateAbacus, type AbacusProblemData } from './generators/abacus';
import { generateClocks } from './generators/clock';
import {
  generateExpression,
  type ExpressionProblemData,
} from './generators/expression';
import { generateMath, generateVertical } from './generators/math';
import { PATTERNS } from './generators/patterns';
import type {
  ClockProblem,
  Problem,
  SheetSettings,
  SheetType,
  VerticalProblem,
} from '../types';

export interface Metrics {
  contentW: number;
  contentH: number;
  titleH: number;
}

export interface CellModel {
  text: string;
  pinyin: string;
  model: boolean;
  /** Word sheets render the head character large and its words smaller. */
  role?: 'char' | 'word';
}

export interface GridRowModel {
  cells: CellModel[];
}

export interface GridPageModel {
  rows: GridRowModel[];
}

export interface GridModel {
  kind: 'grid';
  metrics: Metrics;
  cellW: number;
  rowH: number;
  pinyinH: number;
  /** 竖排时格子右侧拼音条的宽度；0 表示不显示拼音。 */
  pinyinW: number;
  charPx: number;
  cols: number;
  /** 竖排：每页的「row」实际是一列，列从右向左排列。 */
  vertical: boolean;
  pages: GridPageModel[];
}

export interface NameStrokeCell {
  kind: 'stage' | 'repeat' | 'empty';
  char: string;
  stage: number;
  label: string;
}

export interface NameStrokeRow {
  cells: NameStrokeCell[];
}

export interface NameStrokeModel {
  kind: 'name-stroke';
  metrics: Metrics;
  cellW: number;
  rowH: number;
  pinyinH: number;
  charPx: number;
  cols: number;
  pages: { rows: NameStrokeRow[] }[];
  strokeData: Record<string, CharData>;
}

export interface FourLineRowModel {
  text: string;
  repeatCount: number;
  paragraph: boolean;
  empty: boolean;
  meaning?: string;
  /** 段落首行的缩进宽度（px），其余行省略。 */
  indent?: number;
}

export interface FourLinePageModel {
  rows: FourLineRowModel[];
}

export interface FourLineModel {
  kind: 'fourline';
  metrics: Metrics;
  cellW: number;
  rowH: number;
  charPx: number;
  gap: number;
  pages: FourLinePageModel[];
}

export interface PenModel {
  kind: 'pen';
  metrics: Metrics;
  cellW: number;
  rowH: number;
  cols: number;
  rows: string[];
}

export interface MathModel {
  kind: 'math';
  metrics: Metrics;
  fontPx: number;
  rowHeight: number;
  cols: number;
  pages: Problem[][];
}

export interface VerticalModel {
  kind: 'vertical';
  metrics: Metrics;
  fontPx: number;
  blockHeight: number;
  cols: number;
  pages: VerticalProblem[][];
}

export interface PoemModel {
  kind: 'poem';
  metrics: Metrics;
  vertical: boolean;
  showPinyin: boolean;
  showAuthor: boolean;
  title: string;
  author: string;
  lines: string[];
  notes: string[];
  showNotes: boolean;
  cellSize: number;
  pinyinH: number;
  pinyinSize: number;
}

export interface ExpressionModel {
  kind: 'expression';
  metrics: Metrics;
  fontPx: number;
  cols: number;
  blockHeight: number;
  steps: number;
  pages: ExpressionProblemData[][];
}

export interface AbacusModel {
  kind: 'abacus';
  metrics: Metrics;
  mode: 'read' | 'draw' | 'calc';
  rods: number;
  cols: number;
  blockHeight: number;
  abacusWidth: number;
  fontPx: number;
  pages: AbacusProblemData[][];
}

export interface ClockModel {
  kind: 'clock';
  metrics: Metrics;
  cols: number;
  clockSize: number;
  labelSize: number;
  rowHeight: number;
  pages: ClockProblem[][];
}

export type SheetModel =
  | GridModel
  | NameStrokeModel
  | FourLineModel
  | PenModel
  | MathModel
  | VerticalModel
  | ExpressionModel
  | PoemModel
  | AbacusModel
  | ClockModel;

/** A4 pages occupied by a model (pen and poem models render on a single page). */
export function pageCountOf(model: SheetModel): number {
  return 'pages' in model ? model.pages.length : 1;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function metricsFor(settings: SheetSettings): Metrics {
  const titleH = settings.showTitle ? settings.titleHeight : 0;
  return {
    contentW: Math.max(80, PAGE_WIDTH - settings.hMargin * 2),
    contentH: Math.max(80, PAGE_HEIGHT - settings.vMargin * 2 - titleH),
    titleH,
  };
}

function blankRow(cols: number): GridRowModel {
  return {
    cells: Array.from({ length: cols }, () => ({ text: '', pinyin: '', model: false })),
  };
}

/** Split rows into pages, padding the last page with blank rows. */
function paginate<T>(rows: T[], rowsPerPage: number, makeBlank: () => T): T[][] {
  if (rows.length === 0) rows = [makeBlank()];
  const pages = chunk(rows, rowsPerPage);
  const last = pages[pages.length - 1];
  while (last.length < rowsPerPage) last.push(makeBlank());
  return pages;
}

/** Split generated problems into pages, always yielding at least one page. */
function chunkPages<T>(items: T[], perPage: number): T[][] {
  const pages = chunk(items, perPage);
  return pages.length > 0 ? pages : [[]];
}

interface GridLayout {
  metrics: Metrics;
  cols: number;
  cellW: number;
  pinyinH: number;
  rowH: number;
  rowsPerPage: number;
  charPx: number;
}

/** Geometry shared by every grid-based model. */
function gridLayout(settings: SheetSettings, showPinyin: boolean): GridLayout {
  const metrics = metricsFor(settings);
  const cols = Math.max(1, Math.floor(metrics.contentW / Math.max(12, settings.gridSize)));
  const cellW = metrics.contentW / cols;
  const pinyinH = showPinyin ? Math.round(cellW * 0.42) : 0;
  const rowH = cellW + pinyinH;
  const pitch = rowH + settings.lineSpacing;
  const rowsPerPage = Math.max(1, Math.floor((metrics.contentH + settings.lineSpacing) / pitch));
  const charPx = cellW * (settings.fontSize / 100) * 0.9;
  return { metrics, cols, cellW, pinyinH, rowH, rowsPerPage, charPx };
}

/** Turn grid rows into pages with the shared geometry. */
function gridModel(layout: GridLayout, rows: GridRowModel[]): GridModel {
  const blank = () => blankRow(layout.cols);
  return {
    kind: 'grid',
    metrics: layout.metrics,
    cellW: layout.cellW,
    rowH: layout.rowH,
    pinyinH: layout.pinyinH,
    pinyinW: 0,
    charPx: layout.charPx,
    cols: layout.cols,
    vertical: false,
    pages: paginate(rows, layout.rowsPerPage, blank).map((pageRows) => ({ rows: pageRows })),
  };
}

interface VerticalGridLayout {
  metrics: Metrics;
  /** 每页容纳的列数（有拼音时为「格 + 拼音条」的对数）。 */
  cols: number;
  /** 正方形格子的边长。 */
  cellW: number;
  /** 格子右侧拼音条的宽度；0 表示不显示拼音。 */
  pinyinW: number;
  /** 每列容纳的字数。 */
  rowsPerCol: number;
  charPx: number;
}

/** 拼音条相对格子宽度的比例，与横排拼音区一致。 */
const VERTICAL_PINYIN_RATIO = 0.42;

/** Geometry for vertical (top-to-bottom, right-to-left) grid sheets. */
function verticalGridLayout(
  settings: SheetSettings,
  showPinyin: boolean,
): VerticalGridLayout {
  const metrics = metricsFor(settings);
  const nominal = Math.max(12, settings.gridSize);
  let cols: number;
  let cellW: number;
  let pinyinW = 0;

  if (showPinyin) {
    cols = Math.max(1, Math.floor(metrics.contentW / (nominal * (1 + VERTICAL_PINYIN_RATIO))));
    const pairW = metrics.contentW / cols;
    cellW = pairW / (1 + VERTICAL_PINYIN_RATIO);
    pinyinW = pairW - cellW;
  } else {
    cols = Math.max(1, Math.floor(metrics.contentW / nominal));
    cellW = metrics.contentW / cols;
  }

  const rowsPerCol = Math.max(1, Math.floor(metrics.contentH / cellW));
  const charPx = cellW * (settings.fontSize / 100) * 0.9;
  return { metrics, cols, cellW, pinyinW, rowsPerCol, charPx };
}

function emptyCell(): CellModel {
  return { text: '', pinyin: '', model: false };
}

function blankColumn(rows: number): GridRowModel {
  return { cells: Array.from({ length: rows }, () => emptyCell()) };
}

/** Turn columns of cells into pages with the vertical geometry. */
function verticalGridModel(layout: VerticalGridLayout, columns: GridRowModel[]): GridModel {
  const blank = () => blankColumn(layout.rowsPerCol);
  return {
    kind: 'grid',
    metrics: layout.metrics,
    cellW: layout.cellW,
    rowH: layout.cellW,
    pinyinH: 0,
    pinyinW: layout.pinyinW,
    charPx: layout.charPx,
    cols: layout.cols,
    vertical: true,
    pages: paginate(columns, layout.cols, blank).map((pageColumns) => ({
      rows: pageColumns,
    })),
  };
}

interface FourLineLayout {
  metrics: Metrics;
  cols: number;
  cellW: number;
  rowH: number;
  rowsPerPage: number;
  charPx: number;
}

/** Geometry shared by the English four-line sheets. */
function fourLineLayout(settings: SheetSettings): FourLineLayout {
  const metrics = metricsFor(settings);
  const nominal = Math.max(20, settings.gridSize);
  const cols = Math.max(1, Math.floor(metrics.contentW / nominal));
  const cellW = metrics.contentW / cols;
  const rowH = Math.round(cellW * 1.12);
  const pitch = rowH + settings.lineSpacing;
  const rowsPerPage = Math.max(1, Math.floor((metrics.contentH + settings.lineSpacing) / pitch));
  const charPx = cellW * (settings.fontSize / 100);
  return { metrics, cols, cellW, rowH, rowsPerPage, charPx };
}

function emptyFourLineRow(): FourLineRowModel {
  return { text: '', repeatCount: 0, paragraph: false, empty: true };
}

/** Turn four-line rows into pages with the shared geometry. */
function fourLineModel(
  layout: FourLineLayout,
  gap: number,
  rows: FourLineRowModel[],
): FourLineModel {
  return {
    kind: 'fourline',
    metrics: layout.metrics,
    cellW: layout.cellW,
    rowH: layout.rowH,
    charPx: layout.charPx,
    gap,
    pages: paginate(rows, layout.rowsPerPage, emptyFourLineRow).map((pageRows) => ({
      rows: pageRows,
    })),
  };
}

type VerticalGridType = 'hanzi' | 'hanziParagraph' | 'hanziWords' | 'dictation';

function isVerticalGridType(type: SheetType): type is VerticalGridType {
  return (
    type === 'hanzi' ||
    type === 'hanziParagraph' ||
    type === 'hanziWords' ||
    type === 'dictation'
  );
}

/** 首行缩进可调范围（格 / 字符）；0 表示关闭。 */
const PARAGRAPH_INDENT_MAX = 4;

function paragraphIndentOf(settings: SheetSettings): number {
  const value = Math.round(Number(settings.firstLineIndent) || 0);
  return Math.max(0, Math.min(PARAGRAPH_INDENT_MAX, value));
}

/** 汉字段落：每行一段，段内空白按原逻辑全部忽略。 */
function hanziParagraphs(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ''))
    .filter(Boolean);
}

/**
 * 竖排汉字帖：文字从右向左、按列自上而下流动。
 * - 段落：按每列容量顺排；
 * - 汉字帖：每个输入行占一列，循环铺满；
 * - 组词帖：每个条目占一列，条目内的「生字 + 词语」纵向重复；
 * - 看拼音写词语：每行占一列，拼音注在格子右侧。
 */
function buildVerticalGridModel(
  type: VerticalGridType,
  settings: SheetSettings,
  content: string,
): GridModel {
  const showPinyin = type !== 'hanziParagraph' && settings.showPinyin;
  const layout = verticalGridLayout(settings, showPinyin);
  const { rowsPerCol } = layout;
  const columns: GridRowModel[] = [];

  if (type === 'hanziParagraph') {
    const paragraphs = hanziParagraphs(content);
    if (paragraphs.length === 0) {
      columns.push(blankColumn(rowsPerCol));
    } else {
      // Build the whole cell stream first (with per-paragraph indent), then
      // chunk by column. When indenting, each paragraph starts a fresh column
      // so the two blank cells sit at the top of the column.
      const stream: CellModel[] = [];
      const indent = paragraphIndentOf(settings);
      for (const para of paragraphs) {
        if (indent > 0) {
          while (stream.length % rowsPerCol !== 0) stream.push(emptyCell());
          for (let i = 0; i < indent; i += 1) stream.push(emptyCell());
        }
        for (const ch of Array.from(para)) {
          stream.push({ text: ch, pinyin: '', model: false });
        }
      }
      for (let i = 0; i < stream.length; i += rowsPerCol) {
        const cells = stream.slice(i, i + rowsPerCol);
        while (cells.length < rowsPerCol) cells.push(emptyCell());
        columns.push({ cells });
      }
    }
  } else if (type === 'hanziWords') {
    const entries = parseWordEntries(content);
    if (entries.length === 0) {
      columns.push(blankColumn(rowsPerCol));
    } else {
      const wordSlots = Math.max(1, ...entries.map((entry) => entry.words.length));
      const groupW = 1 + wordSlots;
      const groupsPerColumn = Math.max(1, Math.floor(rowsPerCol / groupW));
      for (const entry of entries) {
        const cells: CellModel[] = [];
        for (let i = 0; i < groupsPerColumn; i += 1) {
          cells.push(...wordGroupCells(entry, i === 0, showPinyin, wordSlots));
        }
        while (cells.length < rowsPerCol) cells.push(emptyCell());
        columns.push({ cells: cells.slice(0, rowsPerCol) });
      }
    }
  } else if (type === 'dictation') {
    for (const line of content.split('\n')) {
      const chars = Array.from(line.trim()).filter((ch) => ch.trim() !== '');
      if (chars.length === 0) continue;
      const cells: CellModel[] = chars.slice(0, rowsPerCol).map((ch) => ({
        text: '',
        pinyin: showPinyin ? pinyinOf(ch) : '',
        model: false,
      }));
      while (cells.length < rowsPerCol) cells.push(emptyCell());
      columns.push({ cells });
    }
    if (columns.length === 0) columns.push(blankColumn(rowsPerCol));
  } else {
    const lines = content
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const tokens = Array.from(line).filter((t) => t !== ' ' && t !== '\t');
      if (tokens.length === 0) continue;
      const cells: CellModel[] = [];
      for (let i = 0; i < rowsPerCol; i += 1) {
        const token = tokens[i % tokens.length];
        cells.push({
          text: token,
          pinyin: showPinyin ? pinyinOf(token) : '',
          model: i < tokens.length,
        });
      }
      columns.push({ cells });
    }
    if (columns.length === 0) columns.push(blankColumn(rowsPerCol));
  }

  return verticalGridModel(layout, columns);
}

function buildGridModel(
  type: SheetType,
  settings: SheetSettings,
  content: string,
): GridModel {
  if (settings.hanziVertical && isVerticalGridType(type)) {
    return buildVerticalGridModel(type, settings, content);
  }
  if (type === 'hanziWords') return buildWordGridModel(settings, content);
  if (type === 'dictation') return buildDictationModel(settings, content);
  if (type === 'blank') return buildBlankModel(settings);

  const showPinyin = settings.showPinyin && (type === 'hanzi' || type === 'name');
  const layout = gridLayout(settings, showPinyin);
  const { cols } = layout;
  const paragraph = type === 'hanziParagraph';

  const blank = () => blankRow(cols);
  const rows: GridRowModel[] = [];

  if (paragraph) {
    const paragraphs = hanziParagraphs(content);
    if (paragraphs.length === 0) {
      rows.push(blank());
    } else {
      const stream: CellModel[] = [];
      const indent = paragraphIndentOf(settings);
      for (const para of paragraphs) {
        if (indent > 0) {
          // 每段另起一行：先把上一段最后一行补满空格。
          while (stream.length % cols !== 0) {
            stream.push({ text: '', pinyin: '', model: false });
          }
          for (let i = 0; i < indent; i += 1) {
            stream.push({ text: '', pinyin: '', model: false });
          }
        }
        for (const ch of Array.from(para)) {
          stream.push({ text: ch, pinyin: pinyinOf(ch), model: false });
        }
      }
      for (let i = 0; i < stream.length; i += cols) {
        const cells = stream.slice(i, i + cols);
        while (cells.length < cols) cells.push({ text: '', pinyin: '', model: false });
        rows.push({ cells });
      }
    }
  } else {
    const lines = content
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      const tokens = Array.from(line).filter((t) => t !== ' ' && t !== '\t');
      if (tokens.length === 0) continue;

      if (type === 'name' && settings.nameOneCharPerRow) {
        for (const token of tokens) {
          const fill = settings.nameNoRepeat ? 1 : cols;
          const cells: CellModel[] = Array.from({ length: fill }, (_, index) => ({
            text: token,
            pinyin: showPinyin ? pinyinOf(token) : '',
            model: index === 0,
          }));
          while (cells.length < cols) cells.push({ text: '', pinyin: '', model: false });
          rows.push({ cells });
        }
        continue;
      }

      if (type === 'name' && settings.nameNoRepeat) {
        const tokenCells: CellModel[] = tokens.map((token) => ({
          text: token,
          pinyin: showPinyin ? pinyinOf(token) : '',
          model: true,
        }));
        for (let i = 0; i < tokenCells.length; i += cols) {
          const cells = tokenCells.slice(i, i + cols);
          while (cells.length < cols) cells.push({ text: '', pinyin: '', model: false });
          rows.push({ cells });
        }
        continue;
      }

      const cells: CellModel[] = [];
      for (let i = 0; i < cols; i += 1) {
        const token = tokens[i % tokens.length];
        cells.push({
          text: token,
          pinyin: showPinyin ? pinyinOf(token) : '',
          model: i < tokens.length,
        });
      }
      rows.push({ cells });
    }
    if (rows.length === 0) rows.push(blank());
  }

  return gridModel(layout, rows);
}

/** 看拼音写词语 / 生字默写 / 听写纸：词语只提供拼音和空格。 */
function buildDictationModel(settings: SheetSettings, content: string): GridModel {
  const showPinyin = settings.showPinyin;
  const layout = gridLayout(settings, showPinyin);
  const { cols } = layout;
  const blank = () => blankRow(cols);
  const rows: GridRowModel[] = [];

  for (const line of content.split('\n')) {
    const chars = Array.from(line.trim()).filter((char) => char.trim() !== '');
    if (chars.length === 0) continue;
    const cells: CellModel[] = chars.map((char) => ({
      text: '',
      pinyin: showPinyin ? pinyinOf(char) : '',
      model: false,
    }));
    while (cells.length < cols) cells.push({ text: '', pinyin: '', model: false });
    rows.push({ cells: cells.slice(0, cols) });
  }

  if (rows.length === 0) rows.push(blank());

  return gridModel(layout, rows);
}

/** 空白练习纸：整页空白格子，仅由格子样式和标题决定。 */
function buildBlankModel(settings: SheetSettings): GridModel {
  const layout = gridLayout(settings, false);
  const rows: GridRowModel[] = Array.from({ length: layout.rowsPerPage }, () =>
    blankRow(layout.cols),
  );
  return gridModel(layout, rows);
}

const WORD_SLOTS_MAX = 3;

interface WordEntry {
  head: string;
  words: string[];
}

function pinyinLabel(text: string): string {
  const parts = Array.from(text)
    .map((char) => pinyinOf(char))
    .filter(Boolean);
  return parts.join(' ');
}

function parseWordEntries(content: string): WordEntry[] {
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const tokens = line.split(/\s+/).filter(Boolean);
      return {
        head: tokens[0] ?? '',
        words: tokens.slice(1, 1 + WORD_SLOTS_MAX),
      };
    })
    .filter((entry) => entry.head.length > 0);
}

/** One 「生字 + 词语」 group; `first` marks the model group in ink. */
function wordGroupCells(
  entry: WordEntry,
  first: boolean,
  showPinyin: boolean,
  wordSlots: number,
): CellModel[] {
  const cells: CellModel[] = [
    {
      text: entry.head,
      pinyin: showPinyin ? pinyinLabel(entry.head) : '',
      model: first,
      role: 'char',
    },
  ];
  for (let i = 0; i < wordSlots; i += 1) {
    cells.push({
      text: entry.words[i] ?? '',
      pinyin: '',
      model: false,
      role: 'word',
    });
  }
  return cells;
}

/**
 * 生字组词帖：每行一个「生字 + 词语」条目，条目在整行重复铺满。
 * 首组生字用墨色，其余组和词语用描红色，形成「看一个、描一串」的节奏。
 */
function buildWordGridModel(settings: SheetSettings, content: string): GridModel {
  const showPinyin = settings.showPinyin;
  const layout = gridLayout(settings, showPinyin);
  const { cols } = layout;

  const entries = parseWordEntries(content);
  const wordSlots = Math.max(1, ...entries.map((entry) => entry.words.length));
  const groupW = 1 + wordSlots;
  const groupsPerRow = Math.max(1, Math.floor(cols / groupW));

  const makeGroup = (entry: WordEntry, first: boolean): CellModel[] =>
    wordGroupCells(entry, first, showPinyin, wordSlots);

  const blank = () => blankRow(cols);
  const rows: GridRowModel[] = entries.length
    ? entries.map((entry) => {
        const cells: CellModel[] = [];
        for (let i = 0; i < groupsPerRow; i += 1) {
          cells.push(...makeGroup(entry, i === 0));
        }
        while (cells.length < cols) cells.push({ text: '', pinyin: '', model: false });
        return { cells: cells.slice(0, cols) };
      })
    : [blank()];

  return gridModel(layout, rows);
}

function emptyNameCell(): NameStrokeCell {
  return { kind: 'empty', char: '', stage: 0, label: '' };
}

/** One character's stroke-by-stroke demo sequence. */
function nameStrokeSequence(
  token: string,
  strokeData: Record<string, CharData>,
): NameStrokeCell[] {
  const data = isHan(token) ? strokeData[token] : undefined;
  if (!data || data.strokes.length === 0) {
    return [{ kind: 'stage', char: token, stage: 0, label: '' }];
  }
  const total = data.strokes.length;
  const py = pinyinOf(token);
  return Array.from({ length: total }, (_, index) => ({
    kind: 'stage',
    char: token,
    stage: index + 1,
    label: index === 0 ? py : `${index + 1}/${total}`,
  }));
}

function blankNameStrokeRow(cols: number): NameStrokeRow {
  return { cells: Array.from({ length: cols }, () => emptyNameCell()) };
}

function buildNameStrokeModel(
  settings: SheetSettings,
  content: string,
  strokeData: Record<string, CharData>,
): NameStrokeModel {
  const showPinyin = settings.showPinyin;
  const { metrics, cols, cellW, pinyinH, rowH, rowsPerPage, charPx } = gridLayout(
    settings,
    showPinyin,
  );
  const fillTrailing = !settings.nameNoRepeat;

  const lines = content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: NameStrokeRow[] = [];

  for (const line of lines) {
    const tokens = Array.from(line).filter((t) => t !== ' ' && t !== '\t');
    if (tokens.length === 0) continue;

    if (settings.nameOneCharPerRow) {
      for (const token of tokens) {
        const sequence = nameStrokeSequence(token, strokeData);
        for (let start = 0; start < sequence.length; start += cols) {
          const cells = sequence.slice(start, start + cols);
          const isLastChunk = start + cols >= sequence.length;
          while (cells.length < cols) {
            if (isLastChunk && fillTrailing) {
              cells.push({
                kind: 'repeat',
                char: token,
                stage: 0,
                label: showPinyin ? pinyinOf(token) : '',
              });
            } else {
              cells.push(emptyNameCell());
            }
          }
          rows.push({ cells });
        }
      }
      continue;
    }

    const sequence = tokens.flatMap((token) => nameStrokeSequence(token, strokeData));

    for (let start = 0; start < sequence.length; start += cols) {
      const cells = sequence.slice(start, start + cols);
      const isLastChunk = start + cols >= sequence.length;
      let repeatIndex = 0;
      while (cells.length < cols) {
        if (isLastChunk && fillTrailing) {
          const token = tokens[repeatIndex % tokens.length];
          repeatIndex += 1;
          cells.push({
            kind: 'repeat',
            char: token,
            stage: 0,
            label: showPinyin ? pinyinOf(token) : '',
          });
        } else {
          cells.push(emptyNameCell());
        }
      }
      rows.push({ cells });
    }
  }

  const pages = paginate(rows, rowsPerPage, () => blankNameStrokeRow(cols)).map(
    (pageRows) => ({ rows: pageRows }),
  );

  return {
    kind: 'name-stroke',
    metrics,
    cellW,
    rowH,
    pinyinH,
    charPx,
    cols,
    pages,
    strokeData,
  };
}

function breakParagraph(
  text: string,
  maxWidth: number,
  font: string,
  firstLineIndent = 0,
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const spaceWidth = measureText(' ', font);
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  // 首行要扣掉缩进宽度，后续行用满宽。
  const lineLimit = () =>
    lines.length === 0 ? Math.max(1, maxWidth - firstLineIndent) : maxWidth;

  for (const word of words) {
    const wordWidth = measureText(word, font);
    if (!current) {
      if (wordWidth > lineLimit()) {
        // extremely long single word — hard break
        let part = '';
        for (const ch of word) {
          if (measureText(part + ch, font) > lineLimit() && part) {
            lines.push(part);
            part = ch;
          } else {
            part += ch;
          }
        }
        current = part;
      } else {
        current = word;
      }
      currentWidth = measureText(current, font);
      continue;
    }

    // Measure each word once and accumulate, instead of re-measuring the
    // whole line for every word (quadratic on long paragraphs).
    const candidateWidth = currentWidth + spaceWidth + wordWidth;
    if (candidateWidth <= lineLimit()) {
      current = `${current} ${word}`;
      currentWidth = candidateWidth;
    } else {
      lines.push(current);
      current = word;
      currentWidth = wordWidth;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildEnglishWordModel(settings: SheetSettings, content: string): FourLineModel {
  const layout = fourLineLayout(settings);
  const rows: FourLineRowModel[] = [];

  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [rawWord, ...rest] = trimmed.split('|');
    const word = rawWord.trim();
    const meaning = rest.join('|').trim();
    if (!word) continue;
    rows.push({
      text: word,
      repeatCount: 1,
      paragraph: false,
      empty: false,
      meaning: settings.englishWordShowMeaning ? meaning : '',
    });
    // 下方留一行空白四线格，供学生临写。
    rows.push({ text: '', repeatCount: 0, paragraph: false, empty: false });
  }

  return fourLineModel(layout, layout.cellW * 0.6, rows);
}

function buildFourLineModel(
  type: SheetType,
  settings: SheetSettings,
  content: string,
): FourLineModel {
  if (type === 'englishWords') return buildEnglishWordModel(settings, content);

  const layout = fourLineLayout(settings);
  const gap = layout.cellW * (type === 'pinyin' ? 0.35 : 0.6);
  const fontCss = `${settings.fontWeight} ${layout.charPx}px ${fontStack(settings.fontId)}`;
  const paragraph = type === 'englishParagraph';
  const rawLines = content.split('\n').map((l) => l.trimEnd());
  const rows: FourLineRowModel[] = [];

  if (paragraph) {
    const indentChars = paragraphIndentOf(settings);
    if (indentChars > 0) {
      // 开启缩进时，换行即分段：每段首行按字符数缩进并单独起行。
      const indent = Math.round(layout.charPx * indentChars);
      const paragraphs = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      for (const para of paragraphs) {
        const lines = breakParagraph(para, layout.metrics.contentW, fontCss, indent);
        lines.forEach((line, index) => {
          rows.push({
            text: line,
            repeatCount: 1,
            paragraph: true,
            empty: false,
            ...(index === 0 ? { indent } : {}),
          });
        });
      }
    } else {
      const lines = breakParagraph(content, layout.metrics.contentW, fontCss);
      for (const line of lines) {
        rows.push({ text: line, repeatCount: 1, paragraph: true, empty: false });
      }
    }
  } else {
    for (const line of rawLines) {
      if (!line.trim()) continue;
      const text = line.trim();
      const w = measureText(text, fontCss);
      const repeatCount = Math.max(
        1,
        Math.min(80, Math.floor((layout.metrics.contentW + gap) / (w + gap))),
      );
      rows.push({ text, repeatCount, paragraph: false, empty: false });
    }
  }

  return fourLineModel(layout, gap, rows);
}

function buildPenModel(settings: SheetSettings): PenModel {
  const metrics = metricsFor(settings);
  const cols = Math.max(1, Math.floor(metrics.contentW / Math.max(20, settings.gridSize)));
  const cellW = metrics.contentW / cols;
  const rowH = Math.round(cellW * 1.02);
  const pitch = rowH + settings.lineSpacing;
  const rowsPerPage = Math.max(1, Math.floor((metrics.contentH + settings.lineSpacing) / pitch));
  const rows: string[] = [];
  for (let i = 0; i < rowsPerPage; i += 1) {
    rows.push(PATTERNS[i % PATTERNS.length].id);
  }
  return { kind: 'pen', metrics, cellW, rowH, cols, rows };
}

function buildMathModel(
  type: Extract<SheetType, 'compare' | 'addSub' | 'mixed' | 'division' | 'multiplication'>,
  settings: SheetSettings,
  seed: number,
): MathModel {
  const metrics = metricsFor(settings);
  const fontPx = 33 * (settings.fontSize / 100);
  const rowHeight = fontPx * 2.55 + settings.lineSpacing;
  const cols = 3;
  const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / rowHeight));
  const perPage = cols * rowsPerPage;
  const problems = generateMath(type, settings, seed);
  const pages = chunkPages(problems, perPage);
  return { kind: 'math', metrics, fontPx, rowHeight, cols, pages };
}

function buildVerticalModel(settings: SheetSettings, seed: number): VerticalModel {
  const metrics = metricsFor(settings);
  const digits = settings.verticalDigits === 3 ? 3 : 2;
  const heightFactor =
    settings.verticalOperation === 'div'
      ? 5.2
      : settings.verticalOperation === 'mul'
        ? 6.4
        : settings.verticalOperation === 'mixed'
          ? 7.2
          : 6;
  const fontPx = 30 * (settings.fontSize / 100);
  const blockHeight = fontPx * heightFactor + 20;
  const cols = digits === 3 ? 3 : 4;
  const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / blockHeight));
  const perPage = cols * rowsPerPage;
  const problems = generateVertical(settings, seed);
  const pages = chunkPages(problems, perPage);
  return { kind: 'vertical', metrics, fontPx, blockHeight, cols, pages };
}

function buildPoemModel(settings: SheetSettings, content: string): PoemModel {
  const metrics = metricsFor(settings);
  const raw = content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let title = '';
  let author = '';
  let notes: string[] = [];
  let lines: string[] = [];

  if (raw.length > 0) {
    const head = raw[0].split('|').map((part) => part.trim());
    if (head.length >= 2) {
      title = head[0] ?? '';
      author = [head[1], head[2]].filter(Boolean).join(' · ');
      lines = raw.slice(1);
    } else {
      title = raw[0];
      lines = raw.slice(1);
    }
  }
  lines = lines.filter((line) => {
    const match = line.match(/^(?:注|注释)[：:]\s*(.*)$/);
    if (!match) return true;
    if (match[1]) notes.push(match[1]);
    return false;
  });
  if (lines.length === 0) lines = [''];

  const vertical = settings.poemVertical;
  const showPinyin = settings.showPinyin && !vertical;
  const maxLine = Math.max(...lines.map((line) => Array.from(line).length), 1);

  const cellSize = vertical
    ? Math.max(
        22,
        Math.min(
          54,
          Math.floor(metrics.contentH / Math.max(maxLine, 1)),
          Math.floor((metrics.contentW - 24) / Math.max(lines.length, 1)),
        ),
      )
    : Math.max(
        24,
        Math.min(
          64,
          Math.floor(metrics.contentW / maxLine),
          Math.floor(metrics.contentH / Math.max(1, lines.length * 1.5)),
        ),
      );

  const pinyinH = showPinyin ? Math.round(cellSize * 0.34) : 0;
  return {
    kind: 'poem',
    metrics,
    vertical,
    showPinyin,
    showAuthor: settings.poemShowAuthor,
    title,
    author,
    lines,
    notes,
    showNotes: settings.poemShowNotes,
    cellSize,
    pinyinH,
    pinyinSize: Math.max(8, Math.round(cellSize * 0.26)),
  };
}

function buildExpressionModel(settings: SheetSettings, seed: number): ExpressionModel {
  const metrics = metricsFor(settings);
  const fontPx = 26 * (settings.fontSize / 100);
  const steps = settings.expressionSteps === 3 ? 3 : 2;
  const cols = 2;
  const blockHeight = fontPx * (2 + steps * 1.45) + 16;
  const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / blockHeight));
  const problems = generateExpression(settings, seed);
  const pages = chunkPages(problems, cols * rowsPerPage);
  return {
    kind: 'expression',
    metrics,
    fontPx,
    cols,
    blockHeight,
    steps,
    pages,
  };
}

function buildAbacusModel(settings: SheetSettings, seed: number): AbacusModel {
  const metrics = metricsFor(settings);
  const mode = settings.abacusMode;
  const rods = settings.abacusRods;
  const problems = generateAbacus(settings, seed);

  if (mode === 'calc') {
    const fontPx = 24 * (settings.fontSize / 100);
    const cols =
      rods === 1 && settings.abacusTerms <= 3
        ? 2
        : rods === 2 && settings.abacusTerms <= 2
          ? 2
          : 1;
    const blockHeight = fontPx * 2.6 + 14;
    const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / blockHeight));
    const pages = chunkPages(problems, cols * rowsPerPage);
    return {
      kind: 'abacus',
      metrics,
      mode,
      rods,
      cols,
      blockHeight,
      abacusWidth: 0,
      fontPx,
      pages,
    };
  }

  const cols = 3;
  const cellW = metrics.contentW / cols;
  const { width: viewWidth, height: viewHeight } = abacusViewBox(rods);
  const abacusWidth = Math.min(cellW * 0.88, rods * 36 + 30);
  const abacusHeight = abacusWidth * (viewHeight / viewWidth);
  const fontPx = 20 * (settings.fontSize / 100);
  const blockHeight = abacusHeight + 52;
  const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / blockHeight));
  const pages = chunkPages(problems, cols * rowsPerPage);
  return {
    kind: 'abacus',
    metrics,
    mode,
    rods,
    cols,
    blockHeight,
    abacusWidth,
    fontPx,
    pages,
  };
}

function buildClockModel(settings: SheetSettings, seed: number): ClockModel {
  const metrics = metricsFor(settings);
  const cols = 5;
  const cellW = metrics.contentW / cols;
  const clockSize = Math.round(
    Math.min(cellW * 0.74, 120) * (settings.fontSize / 65),
  );
  const labelSize = Math.round(clockSize * 0.16);
  const rowHeight = clockSize + labelSize * 2 + 18;
  const rowsPerPage = Math.max(1, Math.floor(metrics.contentH / rowHeight));
  const perPage = cols * rowsPerPage;
  const problems = generateClocks(settings, seed);
  const pages = chunkPages(problems, perPage);
  return { kind: 'clock', metrics, cols, clockSize, labelSize, rowHeight, pages };
}

export function buildSheetModel(
  type: SheetType,
  settings: SheetSettings,
  content: string,
  seed: number,
  strokeData: Record<string, CharData> = {},
): SheetModel {
  const meta = SHEET_BY_ID[type];
  if (type === 'name' && settings.nameStrokeOrder) {
    const unique = uniqueHanChars(content);
    if (unique.length > 0 && unique.every((char) => Boolean(strokeData[char]))) {
      return buildNameStrokeModel(settings, content, strokeData);
    }
  }
  switch (meta.kind) {
    case 'grid':
    case 'gridFlow':
      return buildGridModel(type, settings, content);
    case 'fourline':
    case 'fourlineFlow':
      return buildFourLineModel(type, settings, content);
    case 'pen':
      return buildPenModel(settings);
    case 'math':
      return buildMathModel(
        type as Extract<SheetType, 'compare' | 'addSub' | 'mixed' | 'division' | 'multiplication'>,
        settings,
        seed,
      );
    case 'vertical':
      return buildVerticalModel(settings, seed);
    case 'expression':
      return buildExpressionModel(settings, seed);
    case 'poem':
      return buildPoemModel(settings, content);
    case 'abacus':
      return buildAbacusModel(settings, seed);
    case 'clock':
      return buildClockModel(settings, seed);
  }
}
