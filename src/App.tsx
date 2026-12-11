import { useEffect, useRef } from 'react';
import { Inspector } from './components/Inspector';
import { PresetDialog } from './components/PresetDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { Stage } from './components/Stage';
import { TitleBar } from './components/TitleBar';
import { setActiveLanguage } from './i18n';
import { useT } from './i18n/useT';
import { initAnalytics, track } from './lib/analytics';
import { isWorkbookPreset, presetById } from './lib/presets';
import { isNarrowViewport } from './lib/viewport';
import { useApp } from './store/useApp';
import { useLicense } from './store/useLicense';

const THEME_COLOR: Record<string, string> = {
  light: '#f4f6fa',
  dark: '#10141d',
};

export default function App() {
  const t = useT();
  const language = useApp((s) => s.language);
  const showSidebar = useApp((s) => s.showSidebar);
  const showInspector = useApp((s) => s.showInspector);
  const setSidebar = useApp((s) => s.setSidebar);
  const setInspector = useApp((s) => s.setInspector);
  const theme = useApp((s) => s.theme);
  const settingsOpen = useApp((s) => s.settingsOpen);
  const activeType = useApp((s) => s.activeType);
  const activeTool = useApp((s) => s.activeTool);

  useEffect(() => {
    void initAnalytics();
  }, []);

  // 分享链接：?preset=<id> 打开即套用，应用后从地址栏移除，避免刷新时重复覆盖。
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('preset');
    if (!id) return;
    const preset = presetById(id);
    if (!preset) return;
    if (isWorkbookPreset(preset)) useApp.getState().applyWorkbook(preset);
    else useApp.getState().applyPreset(preset);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('preset');
      window.history.replaceState({}, '', url);
    } catch {
      /* file:// 等环境可能不允许改写地址，忽略即可。 */
    }
    void initAnalytics().then(() =>
      track('preset_used', {
        preset: preset.id,
        category: preset.category,
        source: 'link',
      }),
    );
  }, []);

  // 跳过首次渲染，只统计用户主动切换字帖类型的行为；
  // 同一次运行内每种字帖只报一次，避免反复切换刷爆事件额度。
  const firstSheet = useRef(true);
  const seenSheets = useRef(new Set<string>());
  useEffect(() => {
    if (firstSheet.current) {
      firstSheet.current = false;
      return;
    }
    if (seenSheets.current.has(activeType)) return;
    seenSheets.current.add(activeType);
    track('sheet_selected', { sheet: activeType });
  }, [activeType]);

  useEffect(() => {
    if (activeTool) track('tool_opened', { tool: activeTool });
  }, [activeTool]);

  useEffect(() => {
    if (settingsOpen) track('settings_opened');
  }, [settingsOpen]);

  useEffect(() => {
    void useLicense.getState().refresh();
    const desktop = window.desktop;
    if (!desktop?.isElectron) return;
    const offOpen = desktop.onOpenSettings(() => useApp.getState().setSettingsOpen(true));
    const offChanged = desktop.onLicenseChanged(() => {
      void useLicense.getState().refresh();
    });
    return () => {
      offOpen();
      offChanged();
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', THEME_COLOR[theme] ?? THEME_COLOR.dark);
    const bridge = window.desktop;
    if (bridge?.setTheme) {
      void bridge.setTheme(theme).catch(() => {
        /* older shells may not expose theming */
      });
    }
  }, [theme]);

  useEffect(() => {
    setActiveLanguage(language);
    document.documentElement.lang = language;
    document.title = t('app.name');
    const bridge = window.desktop;
    if (bridge?.setLanguage) {
      void bridge.setLanguage(language).catch(() => {
        /* older shells may not expose language sync */
      });
    }
  }, [language, t]);

  useEffect(() => {
    if (isNarrowViewport()) {
      setSidebar(false);
      setInspector(false);
    }
    let wasNarrow = isNarrowViewport();
    const onResize = () => {
      const narrow = isNarrowViewport();
      if (narrow && !wasNarrow) {
        setSidebar(false);
        setInspector(false);
      }
      wasNarrow = narrow;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setSidebar, setInspector]);

  return (
    <div className="app">
      <TitleBar />
      <div className="app-body">
        {(showSidebar || showInspector) && (
          <div
            className="drawer-scrim"
            aria-hidden="true"
            onClick={() => {
              setSidebar(false);
              setInspector(false);
            }}
          />
        )}
        <Sidebar open={showSidebar} />
        <Inspector open={showInspector} />
        <Stage />
      </div>
      {settingsOpen && <SettingsDialog />}
      <PresetDialog />
    </div>
  );
}
