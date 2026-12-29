import { highlightMarkdown } from './markdownHighlight.js';

/** Paint Markdown colours behind the real textarea so typing, undo and IME stay native. */
export function bindEditorHighlight(textarea, layer) {
  if (!textarea || !layer) return { paint() {}, sync() {} };
  const wrap = textarea.closest('.editor-textarea-wrap');
  let composing = false;

  const sync = () => {
    layer.style.width = `${textarea.clientWidth}px`;
    layer.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  };

  const paint = () => {
    if (composing) return;
    const html = highlightMarkdown(textarea.value);
    layer.innerHTML = html.endsWith('\n') || !html ? `${html}\n` : html;
    sync();
  };

  textarea.addEventListener('scroll', sync);
  textarea.addEventListener('compositionstart', () => {
    composing = true;
    wrap?.classList.add('is-composing');
  });
  textarea.addEventListener('compositionend', () => {
    composing = false;
    wrap?.classList.remove('is-composing');
    paint();
  });
  new ResizeObserver(sync).observe(textarea);
  paint();
  return { paint, sync };
}
