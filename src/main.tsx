import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { getCustomFont, initCustomFonts } from './lib/customFonts';
import { FONTS } from './lib/fonts';
import { useApp } from './store/useApp';
import './styles/app.css';
import './styles/customFonts.css';
import './styles/refresh.css';
import './styles/theme.css';
import './styles/license.css';
import './styles/glass.css';
import './styles/presets.css';

const desktop = window.desktop;
if (desktop?.isElectron) {
  document.documentElement.dataset.electron = 'true';
  document.documentElement.dataset.platform = desktop.platform;
}

// Apply the saved theme before React paints to avoid a flash of the wrong mode.
const initialTheme = useApp.getState().theme;
document.documentElement.dataset.theme = initialTheme;
document.documentElement.style.colorScheme = initialTheme;

// 自定义字体：启动即加载缓存；就绪后把指向失效字体的字帖回落到楷体。
void initCustomFonts().then(() => {
  const state = useApp.getState();
  const stale = new Set<string>();
  for (const settings of Object.values(state.settingsByType)) {
    const id = settings.fontId;
    if (!id || FONTS.some((font) => font.id === id) || getCustomFont(id)) continue;
    stale.add(id);
  }
  stale.forEach((id) => state.resetFontId(id));
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
