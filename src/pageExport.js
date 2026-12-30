import { fontsChangedSince, pageContentHeight, pageOverflow, pagePixels, settleFonts, settleImages, squeezePage } from './articlePages.js';
import { createExportImages, lendRemoteImages } from './exportImages.js';
import { collectPageText } from './pagePdf.js';

const LINKEDIN_BYTES = 5 * 1024 * 1024;
// Rounding and late font swaps may add a few pixels; the margin is at least 24px.
const OVERFLOW_TOLERANCE = 8;
// A font swap moves a few lines. Anything larger is not a font swap.
const FONT_GROWTH = 0.15;
const RELAYOUTS = 2;

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片编码失败'))), type, quality);
  });
}

// The layout stays at page size; only the raster is scaled.
async function drawPage(page, background, pixels, images) {
  const { domToCanvas } = await import('modern-screenshot');
  const source = await domToCanvas(page, {
    ...images.drawOptions,
    scale: pixels.scale,
    backgroundColor: background,
    width: page.offsetWidth,
    height: page.offsetHeight,
    features: { copyScrollbar: false },
  });
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d', { colorSpace: 'srgb' });
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function overflowError(page, lateFonts) {
  const error = new Error(`第 ${page.dataset.page || 1} 页内容超出页面，已停止导出以免内容被截断`);
  error.lateFonts = lateFonts;
  return error;
}

/**
 * `squeeze` lets a page that grew because web fonts arrived late shrink a
 * little. Without it such a page is refused, so that it can be laid out again.
 */
export async function renderPageImage(page, config, { images = createExportImages(), squeeze = false } = {}) {
  const pixels = pagePixels(config);
  const drawn = page.cloneNode(true);
  const giveBack = lendRemoteImages(page, drawn);
  const mount = document.createElement('div');
  mount.className = 'poster-export-mount article-page-mount';
  mount.append(drawn);
  document.body.append(mount);
  try {
    // Both the check below and the text layer need the final layout.
    await settleImages(drawn);
    const missing = await images.missing(drawn);
    let squeezed = false;
    const check = () => {
      const over = pageOverflow(drawn, config);
      if (over <= OVERFLOW_TOLERANCE) return false;
      const lateFonts = fontsChangedSince(page) && over <= pageContentHeight(config) * FONT_GROWTH;
      if (!lateFonts || !squeeze || squeezed) throw overflowError(page, lateFonts);
      squeezePage(drawn, config);
      squeezed = true;
      if (pageOverflow(drawn, config) > OVERFLOW_TOLERANCE) throw overflowError(page, false);
      return true;
    };
    check();
    let texts = collectPageText(drawn);
    let canvas = await drawPage(drawn, config.background, pixels, images);
    // Fonts that arrived while drawing may have moved the text.
    if (!squeezed && fontsChangedSince(page) && check()) {
      texts = collectPageText(drawn);
      canvas = await drawPage(drawn, config.background, pixels, images);
    }
    if (canvas.width !== pixels.width || canvas.height !== pixels.height) {
      throw new Error(`导出尺寸是 ${canvas.width}×${canvas.height}，目标是 ${pixels.width}×${pixels.height}`);
    }
    const type = config.format === 'png' ? 'image/png' : 'image/jpeg';
    let quality = config.quality;
    let blob = await canvasBlob(canvas, type, quality);
    let adjusted = false;
    if (config.preset === 'linkedin' && config.format === 'jpeg') {
      while (blob.size > LINKEDIN_BYTES && quality > 0.7) {
        quality = Math.round((quality - 0.05) * 100) / 100;
        blob = await canvasBlob(canvas, type, quality);
        adjusted = true;
      }
    }
    return { blob, quality, adjusted, overLimit: blob.size > LINKEDIN_BYTES, width: canvas.width, height: canvas.height, texts, missing };
  } finally {
    giveBack();
    mount.remove();
  }
}

/**
 * Render the pages that `choose` picks. When web fonts arrive midway and push
 * content off a page, the article is laid out again with those fonts.
 */
export async function renderPages(pages, config, { choose = (all) => all, relayout, onRelayout, onStep = () => {} } = {}) {
  const images = createExportImages();
  for (let attempt = 0; ; attempt++) {
    const chosen = choose(pages);
    await images.preload(chosen);
    onStep();
    const squeeze = !relayout || attempt >= RELAYOUTS;
    try {
      const rendered = [];
      for (const page of chosen) {
        rendered.push(await renderPageImage(page, config, { images, squeeze }));
        onStep();
      }
      return rendered;
    } catch (error) {
      if (!error.lateFonts || squeeze) throw error;
      onStep();
      onRelayout?.();
      await settleFonts();
      pages = await relayout();
      onStep();
      if (!pages?.length) throw error;
    }
  }
}

export function pageFilename(index, format) {
  return `article-${String(index).padStart(3, '0')}.${format === 'png' ? 'png' : 'jpeg'}`;
}
