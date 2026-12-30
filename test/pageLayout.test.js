// Pagination depends on real layout, so these checks run in headless Chrome.
// They are skipped without Chrome, and in CI unless PAGE_LAYOUT_TEST=1.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const chromePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((path) => path && existsSync(path));
const skip = !chromePath ? 'Chrome not found' : process.env.CI && !process.env.PAGE_LAYOUT_TEST ? 'set PAGE_LAYOUT_TEST=1 to run in CI' : false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('pages keep their content and layout in a real browser', { skip, timeout: 120000 }, async (t) => {
  const { createServer } = await import('vite');
  const cache = mkdtempSync(join(tmpdir(), 'moyun-pages-'));
  const server = await createServer({
    configFile: false,
    cacheDir: join(cache, 'vite'),
    logLevel: 'error',
    server: { port: 0, host: '127.0.0.1', hmr: false },
    optimizeDeps: { entries: ['scripts/page-layout-checks.mjs'] },
    plugins: [{
      name: 'page-layout-checks',
      configureServer(dev) {
        dev.middlewares.use('/checks', (request, response) => {
          response.setHeader('content-type', 'text/html; charset=utf-8');
          response.end('<!doctype html><meta charset="utf-8"><body><script type="module" src="/scripts/page-layout-checks.mjs"></script>');
        });
      },
    }],
  });
  await server.listen();
  const profile = join(cache, 'profile');
  const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let socket;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(100);
    await sleep(200);
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const waiting = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      waiting.get(message.id)?.(message.result || {});
    };
    const send = (method, params) => new Promise((resolve) => {
      waiting.set(++id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    const run = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result?.value;
    };
    await send('Page.navigate', { url: `http://127.0.0.1:${server.httpServer.address().port}/checks` });
    for (let i = 0; i < 300 && !(await run('typeof window.runPageChecks === "function"')); i++) await sleep(100);
    const results = await run('window.runPageChecks()');
    assert.ok(Object.keys(results).length >= 12);
    for (const [name, problems] of Object.entries(results)) {
      await t.test(name, () => assert.deepEqual(problems, []));
    }
  } finally {
    socket?.close();
    const exited = new Promise((resolve) => chrome.once('exit', resolve));
    chrome.kill();
    await Promise.race([exited, sleep(3000)]);
    await server.close();
    try { rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Chrome may still hold a file. */ }
  }
});
