import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Cloud, Download, Github } from 'lucide-react';
import { useT } from '../i18n/useT';
import {
  MANUAL_DOWNLOAD_CODE,
  MANUAL_DOWNLOAD_URL,
  RELEASES_URL,
} from '../lib/updates';

/**
 * Web-only desktop download entry. Opens a small menu with the two supported
 * channels: GitHub Releases and the Baidu Netdisk mirror.
 *
 * - `export`: inline row inside the export menu (submenu expands in place).
 * - `about`: button in the settings About card (menu opens as a popover).
 */
export function DesktopDownloadMenu({
  variant,
  onNavigate,
}: {
  variant: 'export' | 'about';
  onNavigate?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || variant !== 'about') return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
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
  }, [open, variant]);

  const close = () => {
    setOpen(false);
    onNavigate?.();
  };

  const exportVariant = variant === 'export';

  return (
    <div className={`desktop-download is-${variant}`} ref={rootRef}>
      <button
        type="button"
        className={exportVariant ? 'export-desktop' : 'btn about-desktop'}
        role={exportVariant ? 'menuitem' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Download size={exportVariant ? 17 : 13} />
        {exportVariant ? (
          <span>
            <strong>{t('stage.desktopCta')}</strong>
            <small>{t('stage.desktopCtaHint')}</small>
          </span>
        ) : (
          <span>{t('settings.desktopDownload')}</span>
        )}
        <ChevronDown
          size={exportVariant ? 13 : 11}
          className={`desktop-download-chevron ${open ? 'is-open' : ''}`}
        />
      </button>
      {open && (
        <div className="desktop-download-menu" role="menu">
          <a
            role="menuitem"
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={close}
          >
            <Github size={14} />
            <span>{t('download.github')}</span>
            <ArrowUpRight size={11} />
          </a>
          <a
            role="menuitem"
            href={MANUAL_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={close}
          >
            <Cloud size={14} />
            <span>{t('download.netdisk', { code: MANUAL_DOWNLOAD_CODE })}</span>
            <ArrowUpRight size={11} />
          </a>
        </div>
      )}
    </div>
  );
}
