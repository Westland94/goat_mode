// Playwright harness for browser checks without an HTTP server: every request is intercepted.
//   http://goat.test/<path>                         -> the repo file at <path> (from disk)
//   https://cdn.jsdelivr.net/npm/pyodide@<v>/<file> -> $PYODIDE_DIR/<file> (a local pyodide npm package)
//   anything else (Google Fonts, ...)               -> aborted
// Usage: const { openPage } = require('./harness'); const { page, close } = await openPage('/scratch.html');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const REPO = path.resolve(__dirname, '..', '..');
const HOST = 'goat.test';
// $PYODIDE_DIR, else this folder's npm install, else the dev sandbox's copy
const LOCAL_PYODIDE = path.join(__dirname, 'node_modules', 'pyodide');
const PYODIDE_DIR = path.resolve(process.env.PYODIDE_DIR
  || (fs.existsSync(LOCAL_PYODIDE) ? LOCAL_PYODIDE : '/tmp/claude-0/s/128150516698/scratchpad/npm/node_modules/pyodide'));
const PYODIDE_PREFIX = /^\/npm\/pyodide@[^/]+\//;
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.zip': 'application/zip', '.py': 'text/plain',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.whl': 'application/zip', '.tar': 'application/x-tar',
};

function serveFile(route, root, rel) {
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep) && file !== root) return route.fulfill({ status: 403, body: 'forbidden' });
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({
    status: 200, body: fs.readFileSync(file),
    contentType: MIME[path.extname(file)] || 'application/octet-stream',
    headers: { 'Access-Control-Allow-Origin': '*' },
  });
}

async function handle(route) {
  const u = new URL(route.request().url());
  if (u.host === HOST) {
    let rel = decodeURIComponent(u.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    return serveFile(route, REPO, rel.replace(/^\/+/, ''));
  }
  if (u.host === 'cdn.jsdelivr.net' && PYODIDE_PREFIX.test(u.pathname)) {
    return serveFile(route, PYODIDE_DIR, decodeURIComponent(u.pathname.replace(PYODIDE_PREFIX, '')));
  }
  return route.abort();
}

// Opens http://goat.test<urlPath>. Returns { browser, context, page, logs, close }.
// logs collects console messages and page errors ('PAGEERR ...') for assertions or debugging.
async function openPage(urlPath, { viewport = { width: 1440, height: 900 }, ...contextOptions } = {}) {
  if (!fs.existsSync(path.join(PYODIDE_DIR, 'pyodide.mjs'))) {
    throw new Error(`No pyodide at ${PYODIDE_DIR} — run npm install in tests/e2e or set PYODIDE_DIR`);
  }
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, ...contextOptions });   // e.g. isMobile / hasTouch
  await context.route('**/*', handle);
  const page = await context.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => logs.push('PAGEERR ' + e.message));
  await page.goto(`http://${HOST}${urlPath.startsWith('/') ? '' : '/'}${urlPath}`);
  return { browser, context, page, logs, close: () => browser.close() };
}

module.exports = { openPage, REPO, HOST, PYODIDE_DIR };
