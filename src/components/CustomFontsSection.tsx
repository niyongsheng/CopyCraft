import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Check, Download, Loader2, Pencil, Trash2, Type, Upload, X } from 'lucide-react';
import type { I18nKey } from '../i18n';
import { useT } from '../i18n/useT';
import {
  CustomFontError,
  addFontFile,
  addFontFromUrl,
  addSystemFont,
  listSystemFonts,
  removeCustomFont,
  renameCustomFont,
  supportsSystemFonts,
  useCustomFonts,
  type CustomFontMeta,
  type SystemFontOption,
} from '../lib/customFonts';
import { useApp } from '../store/useApp';

const SOURCE_LABEL_KEYS: Record<CustomFontMeta['source'], I18nKey> = {
  system: 'settings.customFontsSourceSystem',
  file: 'settings.customFontsSourceFile',
  url: 'settings.customFontsSourceUrl',
};

interface Note {
  tone: 'ok' | 'error';
  text: string;
}

/** 设置弹窗内的「自定义字体」分区：上传文件 / 系统字体 / 网络字体 + 列表管理。 */
export function CustomFontsSection() {
  const t = useT();
  const { fonts, persistent } = useCustomFonts();
  const resetFontId = useApp((s) => s.resetFontId);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [url, setUrl] = useState('');
  const [systemOpen, setSystemOpen] = useState(false);
  const [systemLoading, setSystemLoading] = useState(false);
  const [systemFonts, setSystemFonts] = useState<SystemFontOption[] | null>(null);
  const [systemQuery, setSystemQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const systemSupported = useMemo(() => supportsSystemFonts(), []);

  const filteredSystemFonts = useMemo(() => {
    if (!systemFonts) return [];
    const query = systemQuery.trim().toLowerCase();
    if (!query) return systemFonts;
    return systemFonts.filter((font) => font.family.toLowerCase().includes(query));
  }, [systemFonts, systemQuery]);

  const describe = (error: unknown): string => {
    if (error instanceof CustomFontError) {
      switch (error.code) {
        case 'invalid':
          return t('customFonts.errorInvalid');
        case 'tooLarge':
          return t('customFonts.errorTooLarge', { size: error.detail || '?' });
        case 'fetch':
          return t('customFonts.errorFetch', {
            error: error.detail || t('common.unknownError'),
          });
        case 'quota':
          return t('customFonts.errorQuota');
        case 'duplicate':
          return t('customFonts.errorDuplicate');
        case 'tooManyFaces':
          return t('customFonts.errorTooManyFaces', { count: Number(error.detail) || 0 });
        case 'denied':
          return t('customFonts.errorDenied');
        case 'unsupported':
          return t('customFonts.errorUnsupported');
        case 'broken':
          return t('customFonts.errorBroken');
      }
    }
    return t('customFonts.errorFetch', {
      error: error instanceof Error ? error.message : String(error),
    });
  };

  const run = async (action: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      setNote({ tone: 'ok', text: await action() });
    } catch (error) {
      setNote({ tone: 'error', text: describe(error) });
    } finally {
      setBusy(false);
    }
  };

  const onUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run(async () => {
      const meta = await addFontFile(file);
      return t('customFonts.added', { name: meta.name });
    });
  };

  const onDownload = () => {
    if (!url.trim()) return;
    void run(async () => {
      const meta = await addFontFromUrl(url);
      setUrl('');
      return t('customFonts.added', { name: meta.name });
    });
  };

  const onToggleSystem = () => {
    if (systemOpen) {
      setSystemOpen(false);
      return;
    }
    setSystemOpen(true);
    if (systemFonts) return;
    setSystemLoading(true);
    void listSystemFonts()
      .then((list) => setSystemFonts(list))
      .catch((error: unknown) => {
        setSystemOpen(false);
        setNote({ tone: 'error', text: describe(error) });
      })
      .finally(() => setSystemLoading(false));
  };

  const onAddSystem = (option: SystemFontOption) => {
    void run(async () => {
      const meta = await addSystemFont(option.family, option.family, option.postscriptName);
      return t('customFonts.added', { name: meta.name });
    });
  };

  const onRemove = (meta: CustomFontMeta) => {
    void run(async () => {
      await removeCustomFont(meta.id);
      resetFontId(meta.id);
      if (renamingId === meta.id) setRenamingId(null);
      return t('customFonts.removed', { name: meta.name });
    });
  };

  const onRenameSave = (meta: CustomFontMeta) => {
    renameCustomFont(meta.id, renameValue);
    setRenamingId(null);
  };

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <Type size={14} />
        {t('settings.customFonts')}
      </div>

      <div className="custom-fonts-actions">
        <input
          ref={fileInputRef}
          className="custom-fonts-file"
          type="file"
          accept=".ttf,.otf,.woff,.woff2,font/*"
          onChange={onUpload}
          hidden
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
        >
          <Upload size={13} />
          {t('settings.customFontsUpload')}
        </button>
        {systemSupported && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onToggleSystem}
            disabled={busy}
          >
            <Type size={13} />
            {systemOpen
              ? t('settings.customFontsSystemClose')
              : t('settings.customFontsSystem')}
          </button>
        )}
      </div>
      <p className="settings-hint">{t('settings.customFontsUploadHint')}</p>
      <p className="settings-hint">
        {systemSupported
          ? t('settings.customFontsSystemHint')
          : t('settings.customFontsSystemUnsupported')}
      </p>

      {systemOpen && (
        <div className="custom-fonts-system">
          <input
            className="license-input custom-fonts-search"
            value={systemQuery}
            onChange={(event) => setSystemQuery(event.target.value)}
            placeholder={t('settings.customFontsSystemSearch')}
            aria-label={t('settings.customFontsSystemSearch')}
          />
          {systemLoading ? (
            <p className="settings-hint">
              <Loader2 size={12} className="spin" />
              {t('settings.customFontsSystemLoading')}
            </p>
          ) : filteredSystemFonts.length === 0 ? (
            <p className="settings-hint">{t('settings.customFontsSystemEmpty')}</p>
          ) : (
            <ul className="custom-fonts-system-list">
              {filteredSystemFonts.map((option) => (
                <li key={option.family}>
                  <button
                    type="button"
                    onClick={() => onAddSystem(option)}
                    disabled={busy}
                  >
                    {option.family}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="custom-fonts-url">
        <input
          className="license-input"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onDownload();
          }}
          placeholder={t('settings.customFontsUrlPlaceholder')}
          aria-label={t('settings.customFontsUrl')}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={onDownload}
          disabled={busy || !url.trim()}
        >
          {busy ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
          {busy
            ? t('settings.customFontsDownloading')
            : t('settings.customFontsDownload')}
        </button>
      </div>

      {note && <p className={'license-note is-' + note.tone}>{note.text}</p>}
      {!persistent && (
        <p className="settings-hint">{t('settings.customFontsSessionOnly')}</p>
      )}

      {fonts.length === 0 ? (
        <p className="settings-hint">{t('settings.customFontsEmpty')}</p>
      ) : (
        <ul className="custom-fonts-list">
          {fonts.map((meta) => {
            const previewFamily = '"' + meta.family + '", sans-serif';
            return (
              <li
                key={meta.id}
                className={
                  'custom-fonts-item' + (meta.status === 'error' ? ' is-error' : '')
                }
              >
                {renamingId === meta.id ? (
                  <>
                    <input
                      className="license-input custom-fonts-rename"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') onRenameSave(meta);
                        if (event.key === 'Escape') setRenamingId(null);
                      }}
                      aria-label={t('settings.customFontsRename')}
                      autoFocus
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onRenameSave(meta)}
                      title={t('settings.customFontsRenameSave')}
                      aria-label={t('settings.customFontsRenameSave')}
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setRenamingId(null)}
                      title={t('settings.customFontsRenameCancel')}
                      aria-label={t('settings.customFontsRenameCancel')}
                    >
                      <X size={13} />
                    </button>
                  </>
                ) : (
                  <>
                    <span
                      className="custom-fonts-name"
                      style={{ fontFamily: previewFamily }}
                    >
                      {meta.name}
                    </span>
                    <span className="custom-fonts-badge">
                      {t(SOURCE_LABEL_KEYS[meta.source])}
                    </span>
                    {meta.status === 'error' && (
                      <span className="custom-fonts-error">
                        {meta.error || t('customFonts.errorBroken')}
                      </span>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => {
                        setRenamingId(meta.id);
                        setRenameValue(meta.name);
                      }}
                      title={t('settings.customFontsRename')}
                      aria-label={t('settings.customFontsRename')}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onRemove(meta)}
                      title={t('settings.customFontsDelete')}
                      aria-label={t('settings.customFontsDelete')}
                      disabled={busy}
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="settings-hint">{t('settings.customFontsHint')}</p>
    </section>
  );
}
