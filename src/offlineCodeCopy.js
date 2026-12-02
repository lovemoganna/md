document.querySelector('.article-container').addEventListener('click', async (event) => {
  const button = event.target.closest('button.code-copy-btn[data-raw-code]');
  if (!button) return;

  const code = decodeURIComponent(button.dataset.rawCode);
  const status = document.getElementById('copy-status');
  try {
    await navigator.clipboard.writeText(code);
    status.textContent = '已复制代码';
  } catch {
    // A local HTML file can be opened where clipboard access is unavailable.
    const field = document.createElement('textarea');
    field.value = code;
    field.setAttribute('aria-label', '代码原文');
    const dialog = document.createElement('dialog');
    const instructions = document.createElement('p');
    instructions.textContent = '代码已选中，可使用系统复制命令。';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭';
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.remove();
      button.focus();
    }, { once: true });
    dialog.append(instructions, field, close);
    document.body.append(dialog);
    dialog.showModal();
    field.select();
  }
});
