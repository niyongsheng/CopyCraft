import html2canvas from 'html2canvas';
import { tGlobal } from '../i18n';
import { customFontFaceCss, customFontsReady } from './customFonts';

const CAPTURE_SCALE = 2;

interface RestoreStyle {
  element: HTMLElement;
  backgroundImage: string;
  backgroundSize: string;
  backgroundRepeat: string;
  backgroundPosition: string;
}

/**
 * html2canvas repeats a background by resizing its tile to an integer canvas
 * size. With a fractional cell width (e.g. 34.95px) every repeat loses the
 * remainder, so the grid drifts further away from the text column after
 * column. Rasterise the whole background of each tiled row/column into one
 * image at capture scale instead — a single image cannot accumulate rounding.
 */
async function rasterizeGridBackgrounds(
  pages: HTMLElement[],
): Promise<() => void> {
  const elements = pages.flatMap((page) =>
    Array.from(
      page.querySelectorAll<HTMLElement>('[data-grid-tile]'),
    ),
  );
  const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
  const pngCache = new Map<string, Promise<string>>();
  const restores: RestoreStyle[] = [];

  const loadImage = (source: string) => {
    let pending = imageCache.get(source);
    if (!pending) {
      pending = (async () => {
        const image = new Image();
        image.src = source;
        await new Promise<void>((resolve) => {
          image.onload = () => resolve();
          image.onerror = () => resolve();
        });
        return image.naturalWidth > 0 ? image : null;
      })();
      imageCache.set(source, pending);
    }
    return pending;
  };

  await Promise.all(
    elements.map(async (element) => {
      const computed = getComputedStyle(element);
      if (!computed.backgroundImage.includes('data:image/svg+xml')) return;

      const sizeParts = computed.backgroundSize
        .split(' ')
        .map((part) => Number.parseFloat(part));
      const tileWidth = sizeParts[0];
      const tileHeight = sizeParts[1];
      if (!tileWidth || !tileHeight) return;

      const imageMatch =
        computed.backgroundImage.match(/url\(["']?(.*?)["']?\)/) ??
        computed.backgroundImage.match(/url\((.*)\)/);
      if (!imageMatch) return;
      const source = imageMatch[1];

      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const repeat = computed.backgroundRepeat;
      const repeatX = repeat !== 'no-repeat' && repeat !== 'repeat-y';
      const repeatY = repeat !== 'no-repeat' && repeat !== 'repeat-x';
      const width = Math.ceil(rect.width);
      const height = Math.ceil(rect.height);
      const cacheKey = `${source}|${width}x${height}|${repeat}`;

      let pngPromise = pngCache.get(cacheKey);
      if (!pngPromise) {
        pngPromise = (async () => {
          const image = await loadImage(source);
          if (!image) return '';
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width * CAPTURE_SCALE);
          canvas.height = Math.max(1, height * CAPTURE_SCALE);
          const ctx = canvas.getContext('2d');
          if (!ctx) return '';

          const columns = repeatX ? Math.ceil(width / tileWidth) : 1;
          const rows = repeatY ? Math.ceil(height / tileHeight) : 1;
          const tileW = (repeatX ? tileWidth : width) * CAPTURE_SCALE;
          const tileH = (repeatY ? tileHeight : height) * CAPTURE_SCALE;
          const stepX = repeatX ? tileWidth * CAPTURE_SCALE : 0;
          const stepY = repeatY ? tileHeight * CAPTURE_SCALE : 0;

          for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
              ctx.drawImage(image, column * stepX, row * stepY, tileW, tileH);
            }
          }
          return canvas.toDataURL('image/png');
        })();
        pngCache.set(cacheKey, pngPromise);
      }

      const png = await pngPromise;
      if (!png) return;

      restores.push({
        element,
        backgroundImage: element.style.backgroundImage,
        backgroundSize: element.style.backgroundSize,
        backgroundRepeat: element.style.backgroundRepeat,
        backgroundPosition: element.style.backgroundPosition,
      });
      element.style.backgroundImage = `url("${png}")`;
      element.style.backgroundSize = `${width}px ${height}px`;
      element.style.backgroundRepeat = 'no-repeat';
      element.style.backgroundPosition = 'left top';
    }),
  );

  return () => {
    for (const restore of restores) {
      restore.element.style.backgroundImage = restore.backgroundImage;
      restore.element.style.backgroundSize = restore.backgroundSize;
      restore.element.style.backgroundRepeat = restore.backgroundRepeat;
      restore.element.style.backgroundPosition = restore.backgroundPosition;
    }
  };
}

/**
 * html2canvas clones the document into an iframe, so fonts registered only
 * through the FontFace API do not follow it. Inject data: URL @font-face
 * rules for the session (CSP font-src allows data:, not blob:) and return a
 * cleanup function.
 */
async function injectCustomFontFaces(): Promise<() => void> {
  await customFontsReady();
  const { css, families } = await customFontFaceCss();
  if (!css) return () => {};
  const style = document.createElement('style');
  style.dataset.copycraftCustomFonts = 'true';
  style.textContent = css;
  document.head.append(style);
  await Promise.all(
    families.map((family) =>
      document.fonts.load('16px "' + family + '"').catch(() => []),
    ),
  );
  await document.fonts.ready;
  return () => style.remove();
}

/**
 * Capture every A4 page as a high-resolution image, encoding each canvas with
 * `encode` so callers only pay for the representation they need.
 */
async function capturePageImages<T>(
  encode: (canvas: HTMLCanvasElement) => Promise<T>,
): Promise<T[]> {
  const removeCustomFontFaces = await injectCustomFontFaces();
  await document.fonts.ready;

  const pageElements = Array.from(
    document.querySelectorAll<HTMLElement>('.sheet-page'),
  );
  if (pageElements.length === 0) {
    throw new Error(tGlobal('export.noPages'));
  }

  const pagesContainer = document.querySelector<HTMLElement>('.pages');
  const previousZoom = pagesContainer?.style.zoom ?? '';
  const previousStyles = pageElements.map((page) => ({
    boxShadow: page.style.boxShadow,
    borderRadius: page.style.borderRadius,
  }));

  if (pagesContainer) {
    pagesContainer.style.zoom = '1';
    pagesContainer.classList.add('is-exporting-pages');
  }
  pageElements.forEach((page) => {
    page.style.boxShadow = 'none';
    page.style.borderRadius = '0';
  });

  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

  let restoreGrids: () => void = () => {};
  try {
    restoreGrids = await rasterizeGridBackgrounds(pageElements);
    const pages: T[] = [];
    for (const page of pageElements) {
      const canvas = await html2canvas(page, {
        scale: CAPTURE_SCALE,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
      });
      pages.push(await encode(canvas));
    }
    return pages;
  } finally {
    restoreGrids();
    removeCustomFontFaces();
    pageElements.forEach((page, index) => {
      page.style.boxShadow = previousStyles[index]?.boxShadow ?? '';
      page.style.borderRadius = previousStyles[index]?.borderRadius ?? '';
    });
    if (pagesContainer) {
      pagesContainer.style.zoom = previousZoom;
      pagesContainer.classList.remove('is-exporting-pages');
    }
  }
}

/** PNG blobs, used by the Word exporter. */
export function capturePageBlobs(): Promise<Blob[]> {
  return capturePageImages(
    (canvas) =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) =>
            result ? resolve(result) : reject(new Error(tGlobal('export.renderFailed'))),
          'image/png',
        );
      }),
  );
}

/** PNG data URLs, used by jsPDF. */
export function capturePageDataUrls(): Promise<string[]> {
  return capturePageImages(async (canvas) => canvas.toDataURL('image/png'));
}
