import type { SystemFont } from '../types/desktop';

let cached: SystemFont[] | null = null;
let pending: Promise<SystemFont[]> | null = null;

/**
 * Installed font families, enumerated by the desktop main process.
 * Resolves to an empty list on the web build or when enumeration fails.
 */
export function loadSystemFonts(): Promise<SystemFont[]> {
  if (cached) return Promise.resolve(cached);

  const bridge = window.desktop;
  if (!bridge?.listSystemFonts) return Promise.resolve([]);

  if (!pending) {
    pending = bridge
      .listSystemFonts()
      .then((fonts) => {
        const unique = new Map<string, SystemFont>();
        for (const font of fonts ?? []) {
          const name = font?.name?.trim();
          if (!name || unique.has(name)) continue;
          const label = font.label?.trim() || name;
          unique.set(name, { name, label });
        }
        cached = [...unique.values()];
        return cached;
      })
      .catch(() => []);
  }
  return pending;
}
