import { pageOverflow, pagePixels, settleImages } from './articlePages.js';
import { collectPageText } from './pagePdf.js';

const LINKEDIN_BYTES = 5 * 1024 * 1024;
// Rounding and late font swaps may add a few pixels; the margin is at least 24px.
const OVERFLOW_TOLERANCE = 8;

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片编码失败'))), type, quality);
  });
}

// The layout stays at page size; only the raster is scaled.
async function drawPage(page, background, pixels) {
  const { domToCanvas } = await import('modern-screenshot');
  const source = await domToCanvas(page, {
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

export async function renderPageImage(page, config) {
  const pixels = pagePixels(config);
  const drawn = page.cloneNode(true);
  const mount = document.createElement('div');
  mount.className = 'poster-export-mount article-page-mount';
  mount.append(drawn);
  document.body.append(mount);
  try {
    // Both the check below and the text layer need the final layout.
    await settleImages(drawn);
    if (pageOverflow(drawn, config) > OVERFLOW_TOLERANCE) {
      throw new Error(`第 ${page.dataset.page || 1} 页内容超出页面，已停止导出以免内容被截断`);
    }
    const texts = collectPageText(drawn);
    const canvas = await drawPage(drawn, config.background, pixels);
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
    return { blob, quality, adjusted, overLimit: blob.size > LINKEDIN_BYTES, width: canvas.width, height: canvas.height, texts };
  } finally {
    mount.remove();
  }
}

export function pageFilename(index, format) {
  return `article-${String(index).padStart(3, '0')}.${format === 'png' ? 'png' : 'jpeg'}`;
}
