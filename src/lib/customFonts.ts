/**
 * 自定义字体：名单存 localStorage，字体文件字节存 IndexedDB。
 *
 * - 系统已安装字体（source: 'system'）只记录族名，不存文件。
 * - 上传的字体文件与网络字体把字节写进 IndexedDB，下次打开自动重新注册。
 * - 注册走 `FontFace` + `ArrayBuffer`，不依赖 `@font-face` URL，因此不受 CSP font-src 限制。
 * - 导出（html2canvas）时由 `customFontFaceCss()` 额外产出 data: URL 的 `@font-face`。
 */
import { useSyncExternalStore } from 'react';

const META_KEY = 'copycraft.customFonts';
const META_VERSION = 1;
const DB_NAME = 'copycraft-fonts';
const DB_VERSION = 1;
const STORE = 'files';
const ID_PREFIX = 'custom:';
const FAMILY_PREFIX = 'CopyCraftCustom_';

/** 单个字体文件上限。 */
export const MAX_FONT_FILE_BYTES = 32 * 1024 * 1024;
/** 单个网络字体（可能由多个 face 组成）总上限。 */
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
/** 单个网络字体的 face 数量上限。 */
export const MAX_FACES = 200;
const DOWNLOAD_CONCURRENCY = 6;
const MAX_NAME_LENGTH = 60;

export type CustomFontSource = 'system' | 'file' | 'url';

export interface CustomFontFaceMeta {
  /** IndexedDB 键后缀；多个 face 可以共用同一个 key（同一份字节）。 */
  key: string;
  weight?: string;
  style?: string;
  unicodeRange?: string;
  bytes: number;
}

export interface CustomFontMeta {
  /** `custom:<16 位十六进制>`，与内置字体 id 天然不冲突。 */
  id: string;
  /** 用户可见名称，字体下拉框显示的就是它。 */
  name: string;
  /** 注册到 document.fonts 的唯一族名。 */
  family: string;
  source: CustomFontSource;
  /** url：原始链接；file：文件名；system：PostScript 名。 */
  origin?: string;
  createdAt: number;
  /** system 恒为空数组（不存文件）。 */
  faces: CustomFontFaceMeta[];
  status: 'ready' | 'error';
  error?: string;
}

export type CustomFontErrorCode =
  | 'invalid'
  | 'tooLarge'
  | 'fetch'
  | 'quota'
  | 'duplicate'
  | 'tooManyFaces'
  | 'denied'
  | 'unsupported'
  | 'broken';

export class CustomFontError extends Error {
  readonly code: CustomFontErrorCode;
  readonly detail: string;

  constructor(code: CustomFontErrorCode, detail = '') {
    super(detail || code);
    this.name = 'CustomFontError';
    this.code = code;
    this.detail = detail;
  }
}

export interface CustomFontsState {
  fonts: CustomFontMeta[];
  /** false 表示 IndexedDB 不可用，字体只在本会话有效。 */
  persistent: boolean;
  ready: boolean;
}

export interface SystemFontOption {
  family: string;
  fullName: string;
  postscriptName: string;
}

interface PendingFont {
  name: string;
  source: CustomFontSource;
  origin?: string;
  faces: CustomFontFaceMeta[];
  buffers: Map<string, ArrayBuffer>;
}

interface ParsedFace {
  url: string;
  weight?: string;
  style?: string;
  unicodeRange?: string;
}

/* ── 模块状态 ─────────────────────────────────────────────── */

const fonts = new Map<string, CustomFontMeta>();
const registered = new Map<string, FontFace[]>();
/** IndexedDB 不可用时的内存兜底，键为 fontId。 */
const sessionBytes = new Map<string, Map<string, ArrayBuffer>>();
const listeners = new Set<() => void>();
let persistent = true;
let initialized = false;
let version = 0;
let snapshot: CustomFontsState = { fonts: [], persistent: true, ready: false };
let initPromise: Promise<void> | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function publish(): void {
  version += 1;
  snapshot = {
    fonts: [...fonts.values()].sort((a, b) => a.createdAt - b.createdAt),
    persistent,
    ready: initialized,
  };
  listeners.forEach((listener) => listener());
}

/* ── 订阅（React） ────────────────────────────────────────── */

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCustomFontsState(): CustomFontsState {
  return snapshot;
}

export function getCustomFontVersion(): number {
  return version;
}

export function useCustomFonts(): CustomFontsState {
  return useSyncExternalStore(subscribe, getCustomFontsState, getCustomFontsState);
}

/** 字体加载完成后 version 变化，依赖它的排版模型需要重算。 */
export function useCustomFontVersion(): number {
  return useSyncExternalStore(subscribe, getCustomFontVersion, getCustomFontVersion);
}

/** 只返回可用的自定义字体，供 fontStack() 同步解析。 */
export function getCustomFont(id: string): CustomFontMeta | undefined {
  const meta = fonts.get(id);
  return meta && meta.status === 'ready' ? meta : undefined;
}

/* ── 名单持久化（localStorage） ──────────────────────────── */

const ID_PATTERN = /^custom:[0-9a-f]{16}$/;
const FAMILY_PATTERN = /^[A-Za-z0-9_]+$/;

function familyFor(id: string): string {
  return `${FAMILY_PREFIX}${id.slice(ID_PREFIX.length)}`;
}

function isMeta(value: unknown): value is CustomFontMeta {
  if (!value || typeof value !== 'object') return false;
  const meta = value as Record<string, unknown>;
  if (typeof meta.id !== 'string' || !ID_PATTERN.test(meta.id)) return false;
  if (typeof meta.name !== 'string' || typeof meta.family !== 'string') return false;
  if (meta.source !== 'system' && meta.source !== 'file' && meta.source !== 'url') return false;
  if (!Array.isArray(meta.faces)) return false;
  return meta.faces.every(
    (face: unknown) =>
      !!face && typeof face === 'object' && typeof (face as { key?: unknown }).key === 'string',
  );
}

function readMetaList(): CustomFontMeta[] {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (parsed as { fonts?: unknown }).fonts;
    if (!Array.isArray(list)) return [];
    return list.filter(isMeta).map((meta) => ({
      ...meta,
      // 名单来自本地存储，族名重新生成，避免把任意字符串注入 CSS。
      family: FAMILY_PATTERN.test(meta.family) ? meta.family : familyFor(meta.id),
      name: meta.name.slice(0, MAX_NAME_LENGTH),
      createdAt: typeof meta.createdAt === 'number' ? meta.createdAt : Date.now(),
      status: meta.status === 'error' ? 'error' : 'ready',
      faces: meta.faces.map((face) => ({ ...face })),
    }));
  } catch {
    // 解析失败按空列表处理，且不改写原值，避免误删用户数据。
    return [];
  }
}

function writeMetaList(): void {
  localStorage.setItem(
    META_KEY,
    JSON.stringify({ v: META_VERSION, fonts: [...fonts.values()] }),
  );
}

/* ── 字节持久化（IndexedDB） ─────────────────────────────── */

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then((db) => {
    if (!db) throw new Error('IndexedDB unavailable');
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    });
  });
}

async function readBytes(key: string): Promise<ArrayBuffer | undefined> {
  const value = await runTransaction<ArrayBuffer | undefined>('readonly', (store) =>
    store.get(key),
  );
  return value ?? undefined;
}

async function writeBytes(key: string, buffer: ArrayBuffer): Promise<void> {
  await runTransaction<IDBValidKey>('readwrite', (store) => store.put(buffer, key));
}

async function deleteBytes(prefix: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    const request = store.getAllKeys();
    request.onsuccess = () => {
      for (const key of request.result) {
        if (typeof key === 'string' && key.startsWith(prefix)) store.delete(key);
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB delete failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB delete aborted'));
  });
}

/* ── FontFace 注册 ───────────────────────────────────────── */

function createFaces(meta: CustomFontMeta, buffers: Map<string, ArrayBuffer>): FontFace[] {
  const faces: FontFace[] = [];
  for (const face of meta.faces) {
    const buffer = buffers.get(face.key);
    if (!buffer) throw new CustomFontError('broken', face.key);
    const descriptors: FontFaceDescriptors = {};
    if (face.weight) descriptors.weight = face.weight;
    if (face.style) descriptors.style = face.style;
    if (face.unicodeRange) descriptors.unicodeRange = face.unicodeRange;
    try {
      faces.push(new FontFace(meta.family, buffer, descriptors));
    } catch (error) {
      throw new CustomFontError(
        'invalid',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return faces;
}

/** load() 成功才算合法字体；失败则调用方不得写入任何缓存。 */
async function loadFaces(faces: FontFace[]): Promise<void> {
  try {
    await Promise.all(faces.map((face) => face.load()));
  } catch (error) {
    throw new CustomFontError('invalid', error instanceof Error ? error.message : String(error));
  }
}

function addToDocument(faces: FontFace[]): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  faces.forEach((face) => document.fonts.add(face));
}

function removeFromDocument(faces: FontFace[]): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  faces.forEach((face) => document.fonts.delete(face));
}

/* ── 校验与命名 ──────────────────────────────────────────── */

function assertSize(bytes: number): void {
  if (bytes > MAX_FONT_FILE_BYTES) {
    throw new CustomFontError('tooLarge', String(Math.round(bytes / 1024 / 1024)));
  }
}

function randomId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function uniqueName(base: string): string {
  const trimmed = (base.trim() || 'Custom font').slice(0, MAX_NAME_LENGTH);
  const taken = new Set([...fonts.values()].map((font) => font.name));
  if (!taken.has(trimmed)) return trimmed;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${trimmed} (${index})`.slice(0, MAX_NAME_LENGTH);
    if (!taken.has(candidate)) return candidate;
  }
  return `${trimmed} (${Date.now()})`;
}

function assertNotDuplicate(name: string, source: CustomFontSource, origin: string): void {
  const clash = [...fonts.values()].some(
    (font) =>
      font.name === name && font.source === source && (font.origin ?? '') === origin,
  );
  if (clash) throw new CustomFontError('duplicate', name);
}

function nameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const family = parsed.searchParams.get('family');
    // css2 链接形如 family=Roboto:wght@700，只取族名部分。
    if (family) return family.split(':')[0].replace(/\+/g, ' ').trim();
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? parsed.hostname;
    return decodeURIComponent(segment.replace(/\.[^.]+$/, '')) || parsed.hostname;
  } catch {
    return url;
  }
}

/* ── 提交一个字体 ────────────────────────────────────────── */

async function commit(pending: PendingFont): Promise<CustomFontMeta> {
  const id = `${ID_PREFIX}${randomId()}`;
  const meta: CustomFontMeta = {
    id,
    name: pending.name,
    family: familyFor(id),
    source: pending.source,
    origin: pending.origin,
    createdAt: Date.now(),
    faces: pending.faces,
    status: 'ready',
  };

  // 先校验再落盘：非法字体不产生任何缓存。
  const faces = createFaces(meta, pending.buffers);
  await loadFaces(faces);

  const keyPrefix = `${id}#`;
  if (persistent) {
    try {
      for (const [key, buffer] of pending.buffers) {
        await writeBytes(`${keyPrefix}${key}`, buffer);
      }
    } catch (error) {
      await deleteBytes(keyPrefix).catch(() => {});
      throw new CustomFontError('quota', error instanceof Error ? error.message : String(error));
    }
  } else {
    sessionBytes.set(id, new Map(pending.buffers));
  }

  fonts.set(id, meta);
  if (persistent) {
    try {
      writeMetaList();
    } catch (error) {
      fonts.delete(id);
      await deleteBytes(keyPrefix).catch(() => {});
      throw new CustomFontError('quota', error instanceof Error ? error.message : String(error));
    }
  }

  registered.set(id, faces);
  addToDocument(faces);
  publish();
  return meta;
}

/* ── 三种来源 ────────────────────────────────────────────── */

/** 系统已安装字体：只记录族名，不下载也不缓存文件。 */
export async function addSystemFont(
  family: string,
  name?: string,
  postscriptName?: string,
): Promise<CustomFontMeta> {
  const base = (name ?? family).trim() || family;
  const origin = postscriptName || family;
  assertNotDuplicate(base, 'system', origin);
  return commit({
    name: uniqueName(base),
    source: 'system',
    origin,
    faces: [],
    buffers: new Map(),
  });
}

export async function addFontFile(file: File): Promise<CustomFontMeta> {
  const base = file.name.replace(/\.[^.]+$/, '') || file.name;
  assertNotDuplicate(base, 'file', file.name);
  const buffer = await file.arrayBuffer();
  assertSize(buffer.byteLength);
  return commit({
    name: uniqueName(base),
    source: 'file',
    origin: file.name,
    faces: [{ key: 'u0', bytes: buffer.byteLength }],
    buffers: new Map([['u0', buffer]]),
  });
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new CustomFontError('fetch', 'empty url');
  const withProtocol = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new CustomFontError('fetch', trimmed);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new CustomFontError('fetch', parsed.protocol);
  }
  return parsed.href;
}

function looksLikeCss(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /\.css$/i.test(parsed.pathname) || parsed.pathname.includes('/css2');
  } catch {
    return false;
  }
}

async function fetchResource(url: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { mode: 'cors', credentials: 'omit' });
  } catch (error) {
    throw new CustomFontError('fetch', error instanceof Error ? error.message : String(error));
  }
  if (!response.ok) throw new CustomFontError('fetch', `HTTP ${response.status}`);
  return response;
}

function parseFontFaceCss(css: string, baseUrl: string): ParsedFace[] {
  const faces: ParsedFace[] = [];
  const blockPattern = /@font-face\s*\{([\s\S]*?)\}/g;
  let block: RegExpExecArray | null;
  while ((block = blockPattern.exec(css))) {
    const body = block[1];
    const src = /src\s*:\s*([^;]+)/i.exec(body)?.[1];
    if (!src) continue;
    const url = /url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(src)?.[1]?.trim();
    if (!url) continue;
    let resolved: string;
    try {
      resolved = new URL(url, baseUrl).href;
    } catch {
      continue;
    }
    faces.push({
      url: resolved,
      weight: /font-weight\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim(),
      style: /font-style\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim(),
      unicodeRange: /unicode-range\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim(),
    });
  }
  return faces;
}

async function downloadAll(urls: string[]): Promise<Map<string, ArrayBuffer>> {
  const result = new Map<string, ArrayBuffer>();
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < urls.length) {
      const url = urls[cursor];
      cursor += 1;
      const response = await fetchResource(url);
      const buffer = await response.arrayBuffer();
      assertSize(buffer.byteLength);
      result.set(url, buffer);
    }
  };
  const workers = Array.from(
    { length: Math.min(DOWNLOAD_CONCURRENCY, urls.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return result;
}

export async function addFontFromUrl(rawUrl: string): Promise<CustomFontMeta> {
  const url = normalizeUrl(rawUrl);
  const base = nameFromUrl(url);
  assertNotDuplicate(base, 'url', url);

  const response = await fetchResource(url);
  const contentType = response.headers.get('content-type') ?? '';

  if (looksLikeCss(url) || contentType.includes('text/css')) {
    const parsed = parseFontFaceCss(await response.text(), url);
    if (parsed.length === 0) throw new CustomFontError('invalid', 'no @font-face rule');
    if (parsed.length > MAX_FACES) {
      throw new CustomFontError('tooManyFaces', String(parsed.length));
    }
    const urls = [...new Set(parsed.map((face) => face.url))];
    const downloaded = await downloadAll(urls);
    let total = 0;
    for (const buffer of downloaded.values()) total += buffer.byteLength;
    if (total > MAX_TOTAL_BYTES) {
      throw new CustomFontError('tooLarge', String(Math.round(total / 1024 / 1024)));
    }
    const keyByUrl = new Map(urls.map((item, index) => [item, `u${index}`]));
    const buffers = new Map<string, ArrayBuffer>();
    for (const [item, buffer] of downloaded) {
      buffers.set(keyByUrl.get(item) ?? 'u0', buffer);
    }
    const faces: CustomFontFaceMeta[] = parsed.map((face) => {
      const key = keyByUrl.get(face.url) ?? 'u0';
      return {
        key,
        weight: face.weight,
        style: face.style,
        unicodeRange: face.unicodeRange,
        bytes: buffers.get(key)?.byteLength ?? 0,
      };
    });
    return commit({ name: uniqueName(base), source: 'url', origin: url, faces, buffers });
  }

  const buffer = await response.arrayBuffer();
  assertSize(buffer.byteLength);
  return commit({
    name: uniqueName(base),
    source: 'url',
    origin: url,
    faces: [{ key: 'u0', bytes: buffer.byteLength }],
    buffers: new Map([['u0', buffer]]),
  });
}

/* ── 管理 ────────────────────────────────────────────────── */

export function renameCustomFont(id: string, name: string): void {
  const meta = fonts.get(id);
  const next = name.trim().slice(0, MAX_NAME_LENGTH);
  if (!meta || !next || next === meta.name) return;
  meta.name = next;
  if (persistent) {
    try {
      writeMetaList();
    } catch {
      /* 改名失败不影响本次会话，内存中已是新名称。 */
    }
  }
  publish();
}

export async function removeCustomFont(id: string): Promise<void> {
  const meta = fonts.get(id);
  if (!meta) return;
  const faces = registered.get(id) ?? [];
  removeFromDocument(faces);
  registered.delete(id);
  sessionBytes.delete(id);
  fonts.delete(id);
  if (persistent) {
    await deleteBytes(`${id}#`).catch(() => {});
    try {
      writeMetaList();
    } catch {
      /* 名单已在内存移除；写入失败时下次打开会读到旧名单，但字节已删。 */
    }
  }
  publish();
}

/* ── 启动加载 ────────────────────────────────────────────── */

async function loadStored(meta: CustomFontMeta): Promise<void> {
  if (meta.source === 'system' || meta.faces.length === 0) {
    meta.status = 'ready';
    meta.error = undefined;
    return;
  }
  try {
    const buffers = new Map<string, ArrayBuffer>();
    for (const face of meta.faces) {
      const buffer = persistent
        ? await readBytes(`${meta.id}#${face.key}`)
        : sessionBytes.get(meta.id)?.get(face.key);
      if (!buffer) throw new CustomFontError('broken', face.key);
      buffers.set(face.key, buffer);
    }
    const faces = createFaces(meta, buffers);
    await loadFaces(faces);
    registered.set(meta.id, faces);
    addToDocument(faces);
    meta.status = 'ready';
    meta.error = undefined;
  } catch (error) {
    // 保留失败痕迹：字体仍留在设置列表里，用户可以看到原因并删除。
    meta.status = 'error';
    meta.error = error instanceof Error ? error.message : String(error);
  }
}

async function doInit(): Promise<void> {
  const list = readMetaList();
  persistent = (await openDb()) !== null;
  for (const meta of list) fonts.set(meta.id, meta);
  await Promise.all(list.map((meta) => loadStored(meta)));
  initialized = true;
  publish();
}

export function initCustomFonts(): Promise<void> {
  if (!initPromise) initPromise = doInit();
  return initPromise;
}

/** 导出/打印前等待自定义字体就绪。 */
export function customFontsReady(): Promise<void> {
  return initCustomFonts();
}

/* ── 系统字体（Local Font Access） ───────────────────────── */

interface LocalFontData {
  family?: string;
  fullName?: string;
  postscriptName?: string;
}

interface LocalFontAccess {
  queryLocalFonts(): Promise<LocalFontData[]>;
}

function localFontAccess(): LocalFontAccess | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
  return typeof candidate === 'function' ? (window as unknown as LocalFontAccess) : null;
}

export function supportsSystemFonts(): boolean {
  return localFontAccess() !== null;
}

export async function listSystemFonts(): Promise<SystemFontOption[]> {
  const access = localFontAccess();
  if (!access) throw new CustomFontError('unsupported');
  let data: LocalFontData[];
  try {
    data = await access.queryLocalFonts();
  } catch {
    throw new CustomFontError('denied');
  }
  const byFamily = new Map<string, SystemFontOption>();
  for (const item of data) {
    const family = String(item?.family ?? '').trim();
    if (!family || byFamily.has(family)) continue;
    byFamily.set(family, {
      family,
      fullName: String(item?.fullName ?? family),
      postscriptName: String(item?.postscriptName ?? ''),
    });
  }
  return [...byFamily.values()].sort((a, b) => a.family.localeCompare(b.family));
}

/* ── 导出用 data: URL @font-face ─────────────────────────── */

function fontMime(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer, 0, 4);
  const tag = String.fromCharCode(view[0] ?? 0, view[1] ?? 0, view[2] ?? 0, view[3] ?? 0);
  if (tag === 'wOF2') return 'font/woff2';
  if (tag === 'wOFF') return 'font/woff';
  if (tag === 'OTTO') return 'font/otf';
  return 'font/ttf';
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/**
 * 为已注册的自定义字体生成 `@font-face` 规则（data: URL）。
 * html2canvas 会把文档克隆进 iframe，只靠 FontFace API 注册的字体不会跟过去，
 * 因此导出时需要把规则注入文档；CSP font-src 允许 data:，不允许 blob:。
 */
export async function customFontFaceCss(): Promise<{ css: string; families: string[] }> {
  const rules: string[] = [];
  const families: string[] = [];
  for (const meta of fonts.values()) {
    if (meta.status !== 'ready' || meta.faces.length === 0) continue;
    const buffers = new Map<string, ArrayBuffer>();
    for (const face of meta.faces) {
      const buffer = persistent
        ? await readBytes(`${meta.id}#${face.key}`)
        : sessionBytes.get(meta.id)?.get(face.key);
      if (buffer) buffers.set(face.key, buffer);
    }
    if (buffers.size === 0) continue;
    families.push(meta.family);
    for (const face of meta.faces) {
      const buffer = buffers.get(face.key);
      if (!buffer) continue;
      const declarations = [
        `font-family: "${meta.family}"`,
        `src: url(data:${fontMime(buffer)};base64,${toBase64(buffer)})`,
      ];
      if (face.weight) declarations.push(`font-weight: ${face.weight}`);
      if (face.style) declarations.push(`font-style: ${face.style}`);
      if (face.unicodeRange) declarations.push(`unicode-range: ${face.unicodeRange}`);
      rules.push(`@font-face { ${declarations.join('; ')}; }`);
    }
  }
  return { css: rules.join('\n'), families };
}
