// Pagination depends on real layout, so these checks run in headless Chrome and
// Firefox. A browser that is not installed is skipped, unless PAGE_LAYOUT_TEST=1
// requires both. The pages report their results back to the test server.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const find = (...paths) => paths.find((path) => path && existsSync(path));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const required = process.env.PAGE_LAYOUT_TEST === '1';

const browsers = [
  {
    name: 'Chrome',
    path: find(
      process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    ),
    args: (profile, url) => [
      '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-gpu', '--window-size=1440,960',
      ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
      url,
    ],
  },
  {
    name: 'Firefox',
    path: find(
      process.env.FIREFOX_PATH,
      'C:/Program Files/Mozilla Firefox/firefox.exe',
      'C:/Program Files (x86)/Mozilla Firefox/firefox.exe',
      '/Applications/Firefox.app/Contents/MacOS/firefox',
      '/usr/bin/firefox', '/usr/lib/firefox/firefox', '/snap/bin/firefox',
    ),
    prepare(profile) {
      const prefs = {
        'browser.shell.checkDefaultBrowser': false,
        'browser.aboutwelcome.enabled': false,
        'browser.startup.homepage_override.mstone': 'ignore',
        'datareporting.policy.dataSubmissionEnabled': false,
        'toolkit.telemetry.reportingpolicy.firstRun': false,
        'app.update.disabledForTesting': true,
      };
      writeFileSync(join(profile, 'user.js'), Object.entries(prefs).map(([key, value]) => `user_pref("${key}", ${JSON.stringify(value)});`).join('\n'));
    },
    args: (profile, url) => [
      '--headless', '--no-remote', ...(process.platform === 'win32' ? ['--wait-for-browser'] : []),
      '--profile', profile, '--window-size=1440,960', url,
    ],
  },
];

async function stop(child) {
  if (child.exitCode !== null || child.signalCode) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
  await Promise.race([exited, sleep(5000)]);
}

async function inBrowser(browser, path, limit = 150000) {
  const { createServer } = await import('vite');
  const cache = mkdtempSync(join(tmpdir(), 'moyun-pages-'));
  const profile = join(cache, 'profile');
  mkdirSync(profile);
  let deliver;
  const delivered = new Promise((resolve) => { deliver = resolve; });
  const server = await createServer({
    configFile: false,
    cacheDir: join(cache, 'vite'),
    logLevel: 'error',
    server: { port: 0, host: '127.0.0.1', hmr: false },
    optimizeDeps: { entries: ['index.html', 'scripts/page-layout-checks.mjs'] },
    plugins: [{
      name: 'page-layout-checks',
      // Installed fonts only, so results do not depend on the network.
      transformIndexHtml: (html) => html.replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>/g, '')
        .replace('</body>', '<script type="module" src="/scripts/export-flow-checks.mjs"></script></body>'),
      configureServer(dev) {
        dev.middlewares.use('/checks', (request, response) => {
          response.setHeader('content-type', 'text/html; charset=utf-8');
          response.end('<!doctype html><meta charset="utf-8"><body><script type="module" src="/scripts/page-layout-checks.mjs"></script>');
        });
        // Stored photos have no file on the server, as on the published site.
        dev.middlewares.use('/assets', (request, response, next) => {
          if (!/^\/photo-/.test(request.url)) return next();
          response.statusCode = 404;
          response.end('404');
        });
        dev.middlewares.use('/__results', (request, response) => {
          const chunks = [];
          request.on('data', (chunk) => chunks.push(chunk));
          request.on('end', () => {
            response.end('ok');
            deliver(JSON.parse(Buffer.concat(chunks).toString()));
          });
        });
      },
    }],
  });
  let child;
  let timer;
  try {
    await server.listen();
    browser.prepare?.(profile);
    const url = `http://127.0.0.1:${server.httpServer.address().port}${path}`;
    child = spawn(browser.path, browser.args(profile, url), {
      stdio: 'ignore',
      detached: process.platform !== 'win32',
      env: { ...process.env, MOZ_CRASHREPORTER_DISABLE: '1', MOZ_DISABLE_AUTO_SAFE_MODE: '1' },
    });
    return await Promise.race([
      delivered,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${browser.name} did not finish ${path} in ${limit / 1000}s`)), limit);
        child.once('error', reject);
        child.once('exit', (code) => reject(new Error(`${browser.name} exited early with ${code}`)));
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (child) await stop(child);
    server.httpServer?.closeAllConnections?.();
    await server.close();
    try { rmSync(cache, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* The browser may still hold a file. */ }
  }
}

const suites = [
  { title: 'pages keep their content and layout', path: '/checks', least: 14 },
  { title: 'repeated exports of a photo article stay complete', path: '/', least: 4 },
];

for (const browser of browsers) {
  const skip = !browser.path && !required ? `${browser.name} not found` : false;
  for (const suite of suites) {
    test(`${suite.title} in ${browser.name}`, { skip, timeout: 180000 }, async (t) => {
      assert.ok(browser.path, `${browser.name} is required by PAGE_LAYOUT_TEST=1 but was not found`);
      const results = await inBrowser(browser, suite.path);
      assert.ok(Object.keys(results).length >= suite.least, JSON.stringify(results));
      for (const [name, problems] of Object.entries(results)) {
        await t.test(name, () => assert.deepEqual(problems, []));
      }
    });
  }
}
