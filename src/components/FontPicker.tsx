import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { FONT_GROUP_KEYS, FONT_LABEL_KEYS } from '../i18n';
import { useT } from '../i18n/useT';
import { FONTS } from '../lib/fonts';
import { loadSystemFonts } from '../lib/systemFonts';
import type { SystemFont } from '../types/desktop';

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

/**
 * Font picker with built-in families plus the desktop's installed fonts.
 * The system list is collapsed by default and can be searched once expanded.
 */
export function FontPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [systemFonts, setSystemFonts] = useState<SystemFont[]>([]);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  useEffect(() => {
    let alive = true;
    void loadSystemFonts().then((fonts) => {
      if (alive) setSystemFonts(fonts);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setSystemOpen(false);
      setQuery('');
    }
  }, [open]);

  const place = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(Math.round(rect.width), 224);
    const left = Math.max(
      8,
      Math.min(Math.round(rect.right - width), window.innerWidth - width - 8),
    );
    const gap = 4;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(460, openUp ? spaceAbove : spaceBelow));
    setPosition(
      openUp
        ? { left, width, bottom: window.innerHeight - rect.top + gap, maxHeight }
        : { left, width, top: rect.bottom + gap, maxHeight },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    place();
    const onScroll = () => place();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Keep a stored family visible when enumeration is unavailable or the font
  // was uninstalled after being chosen.
  const allSystemFonts = useMemo(() => {
    const known =
      FONTS.some((font) => font.id === value) ||
      systemFonts.some((font) => font.name === value);
    return known ? systemFonts : [{ name: value, label: value }, ...systemFonts];
  }, [value, systemFonts]);

  const currentLabel = useMemo(() => {
    const builtIn = FONTS.find((font) => font.id === value);
    if (builtIn) return t(FONT_LABEL_KEYS[builtIn.id]);
    return allSystemFonts.find((font) => font.name === value)?.label ?? value;
  }, [value, allSystemFonts, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allSystemFonts;
    return allSystemFonts.filter(
      (font) =>
        font.label.toLowerCase().includes(q) || font.name.toLowerCase().includes(q),
    );
  }, [query, allSystemFonts]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const menu = open && position && (
    <div
      className={`font-picker-menu ${systemOpen ? 'is-system-open' : ''}`}
      ref={menuRef}
      role="menu"
      aria-label={t('ctl.font')}
      style={{
        left: position.left,
        width: position.width,
        top: position.top,
        bottom: position.bottom,
        maxHeight: position.maxHeight,
      }}
    >
      {!systemOpen &&
        (['中文', '英文'] as const).map((group) => (
          <div className="font-picker-group" key={group}>
            <div className="font-picker-group-label">{t(FONT_GROUP_KEYS[group])}</div>
            {FONTS.filter((font) => font.group === group).map((font) => (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={value === font.id}
                className={`font-picker-item ${value === font.id ? 'is-active' : ''}`}
                key={font.id}
                onClick={() => pick(font.id)}
              >
                <span>{t(FONT_LABEL_KEYS[font.id])}</span>
                {value === font.id && <Check size={12} />}
              </button>
            ))}
          </div>
        ))}

      {allSystemFonts.length > 0 && (
        <div className="font-picker-group font-picker-system">
          <button
            type="button"
            className="font-picker-toggle"
            aria-expanded={systemOpen}
            onClick={() => setSystemOpen((expanded) => !expanded)}
          >
            <ChevronRight
              size={11}
              className={`font-picker-caret ${systemOpen ? 'is-open' : ''}`}
            />
            <span>{t('ctl.fontSystem')}</span>
            <small>{allSystemFonts.length}</small>
          </button>
          {systemOpen && (
            <>
              <div className="font-picker-search">
                <Search size={12} />
                <input
                  value={query}
                  placeholder={t('ctl.fontSearch')}
                  aria-label={t('ctl.fontSearch')}
                  autoFocus
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="font-picker-system-list">
                {filtered.map((font) => (
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={value === font.name}
                    className={`font-picker-item ${value === font.name ? 'is-active' : ''}`}
                    key={font.name}
                    title={font.name}
                    onClick={() => pick(font.name)}
                  >
                    <span>{font.label}</span>
                    {value === font.name && <Check size={12} />}
                  </button>
                ))}
                {filtered.length === 0 && (
                  <p className="font-picker-empty">{t('ctl.fontNoMatch')}</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="control-row select-row font-picker-row">
      <span className="control-label">{t('ctl.font')}</span>
      <button
        type="button"
        ref={triggerRef}
        className={`font-picker-trigger ${open ? 'is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('ctl.font')}
        onClick={() => setOpen((visible) => !visible)}
      >
        <span className="font-picker-value">{currentLabel}</span>
        <ChevronDown size={12} className="font-picker-trigger-caret" />
      </button>
      {menu && createPortal(menu, document.body)}
    </div>
  );
}
