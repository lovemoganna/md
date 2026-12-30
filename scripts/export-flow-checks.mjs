// Runs inside the editor for test/pageLayout.test.js and exports the way a person does.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const $ = (id) => document.getElementById(id);

async function until(read, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}. Toast: ${$('toast-root')?.textContent}`);
    await sleep(50);
  }
}

const downloads = [];
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function anchorClick() {
  if (this.download) downloads.push({ name: this.download, blob: fetch(this.href).then((response) => response.blob()) });
  else click.call(this);
};

async function exportWith(id) {
  downloads.length = 0;
  if (!$('publish-modal').open) $('btn-publish-modal').click();
  $(id).click();
  const file = await until(() => {
    const toast = $('toast-root').textContent;
    if (/失败|超出页面/.test(toast)) throw new Error(`${id}: ${toast.trim()}`);
    return downloads[0];
  }, id, 60000);
  if ($('publish-modal').open) $('btn-close-modal').click();
  return { name: file.name, blob: await file.blob };
}

async function photo(index) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 1200 });
  const context = canvas.getContext('2d');
  context.fillStyle = `hsl(${index * 70} 70% 50%)`;
  context.fillRect(0, 0, 1600, 1200);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  return new File([blob], `photo-${index}.jpg`, { type: 'image/jpeg' });
}

function write(text) {
  const input = $('md-editor-input');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const shown = () => [...document.querySelectorAll('#page-preview-stage .article-page')];

async function inspect(label, expected) {
  await until(() => shown().length, `${label} pages`);
  await Promise.all(shown().flatMap((page) => [...page.querySelectorAll('img')].map((image) => image.decode().catch(() => {}))));
  const problems = [];
  const pages = shown();
  if (pages.length !== expected) problems.push(`${label}: ${pages.length} pages, expected ${expected}`);
  pages.forEach((page, i) => {
    if (page.firstElementChild.offsetHeight > page.offsetHeight - 144) problems.push(`${label}: page ${i + 1} overflows`);
  });
  return problems;
}

async function pngSize(blob) {
  const view = new DataView(await blob.slice(0, 24).arrayBuffer());
  return view.byteLength < 24 ? [0, 0] : [view.getUint32(16), view.getUint32(20)];
}

const pdfPages = async (blob) => (new TextDecoder('latin1').decode(await blob.arrayBuffer()).match(/\/Type\s*\/Page\b/g) || []).length;

async function run() {
  await until(() => $('wechat-article-root') && document.querySelector('[data-doc-id]'), 'the editor');
  const results = {};
  const attempt = async (name, check) => {
    try { results[name] = await check(); } catch (error) { results[name] = [String(error.stack || error)]; }
  };

  write('');
  const transfer = new DataTransfer();
  for (let i = 1; i <= 4; i++) transfer.items.add(await photo(i));
  const picker = $('file-image-input');
  picker.files = transfer.files;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => ($('md-editor-input').value.match(/assets\//g) || []).length === 4, 'uploads');
  const paths = [...$('md-editor-input').value.matchAll(/\((\.\/assets\/[^)]+)\)/g)].map((match) => match[1]);
  const article = `# 照片\n\n${paths.map((path, i) => `第${i + 1}段说明\n\n![照片${i + 1}](${path})`).join('\n\n')}\n\n结尾`;
  write(article);
  await until(() => {
    const images = [...document.querySelectorAll('#wechat-article-root img')];
    return images.length === 4 && images.every((image) => image.src.startsWith('blob:') && image.complete && image.naturalWidth);
  }, 'photos in the preview');
  await sleep(300);

  let flowSize;
  await attempt('posterFromFlow', async () => {
    flowSize = await pngSize((await exportWith('modal-btn-export-poster')).blob);
    return flowSize[0] > 0 && flowSize[1] > 0 ? [] : [`poster is ${flowSize.join('x')}`];
  });

  await attempt('repeatedExport', async () => {
    const problems = [];
    for (const round of [1, 2]) {
      const count = await pdfPages((await exportWith('modal-btn-export-pages-pdf')).blob);
      if (count !== 4) problems.push(`PDF export ${round}: ${count} pages`);
      problems.push(...await inspect(`after PDF export ${round}`, 4));
    }
    const zip = await (await exportWith('modal-btn-export-pages-zip')).blob.text();
    const files = new Set(zip.match(/article-\d+\.jpeg/g) || []).size;
    if (files !== 4) problems.push(`ZIP holds ${files} pages`);
    return problems;
  });

  await attempt('modeSwitch', async () => {
    const problems = [];
    for (const round of [1, 2, 3]) {
      $('btn-preview-flow').click();
      await until(() => !$('wechat-canvas-card').hidden, 'flow mode');
      const stale = shown()[0];
      $('btn-preview-pages').click();
      await until(() => shown()[0] && shown()[0] !== stale, 'new pages');
      problems.push(...await inspect(`switch ${round}`, 4));
    }
    const stale = shown()[0];
    write(`${article}。`);
    await until(() => shown()[0] && shown()[0] !== stale, 'edited pages');
    return [...problems, ...await inspect('edit in page mode', 4)];
  });

  await attempt('posterFromPages', async () => {
    if (!$('wechat-canvas-card').hidden) return ['not in page mode'];
    const { blob } = await exportWith('modal-btn-export-poster');
    const size = await pngSize(blob);
    const problems = [];
    if (!size[0] || !size[1]) return [`poster is ${size.join('x')} (${blob.size} bytes)`];
    if (size[0] !== flowSize?.[0]) problems.push(`poster width ${size[0]}, in flow mode ${flowSize?.[0]}`);
    if (Math.abs(size[1] - flowSize[1]) > 80) problems.push(`poster height ${size[1]}, in flow mode ${flowSize[1]}`);
    (await createImageBitmap(blob)).close();
    if (!$('wechat-canvas-card').hidden) problems.push('export left page mode');
    return problems;
  });
  return results;
}

run().catch((error) => ({ setup: [String(error.stack || error)] }))
  .then((results) => fetch('/__results', { method: 'POST', body: JSON.stringify(results) }));
