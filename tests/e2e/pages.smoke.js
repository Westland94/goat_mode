// Pages smoke test: index.html, scratch.html and stage.html load with no same-origin 404 and no page error
// (uncaught exception), the worker boots, and the stage degrades to a message when its player or scene is missing.
// node tests/e2e/pages.smoke.js   (exit code 1 on failure)
const { openPage, HOST } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

// Opens urlPath, records every same-origin response with status >= 400 (pages and workers alike).
async function visit(urlPath, prepare) {
  const opened = await openPage('/favicon-free.txt');   // a 404 page first, so listeners are in place before the real load
  const bad = [];
  opened.context.on('response', (r) => {
    const u = new URL(r.url());
    if (u.host === HOST && r.status() >= 400 && u.pathname !== '/favicon-free.txt') bad.push(`${r.status()} ${r.request().method()} ${u.pathname}`);
  });
  if (prepare) await prepare(opened.context);
  opened.logs.length = 0;
  await opened.page.goto(`http://${HOST}${urlPath}`);
  await opened.page.waitForLoadState('load');
  return { ...opened, bad };
}

const pageErrors = (logs) => logs.filter((l) => l.startsWith('PAGEERR'));

// A stand-in for the Rive runtime (jsDelivr is not reachable here), so stage.html goes on to ask for its scene.
const RIVE_STUB = 'window.rive = { RuntimeLoader: { setWasmUrl() {} }, Fit: {}, Layout: function () {}, Rive: function () { window.riveStubUsed = true; } };';

(async () => {
  try {
    // index.html: the app and the worker it boots (py/, problems/ and index.json)
    {
      const { page, logs, bad, close } = await visit('/index.html');
      await page.waitForFunction(() => typeof window.goatShim === 'function', null, { timeout: 60000 });
      await page.evaluate(() => window.goatShimInfo.booted);
      await page.waitForSelector('#arena-open', { timeout: 120000 });
      check(bad.length === 0, 'index.html: no same-origin 404s', bad);
      check(pageErrors(logs).length === 0, 'index.html: no page errors', pageErrors(logs));
      await close();
    }
    // scratch.html: its scripts (editor-keys.js, scratch.js), the shim on the first Run, and the worker
    {
      const { page, logs, bad, close } = await visit('/scratch.html');
      await page.waitForFunction(() => !document.getElementById('ctl-run').disabled, null, { timeout: 60000 });
      await page.fill('#scratch-code', 'total = 0\nfor i in range(3):\n    total += i\nprint(total)\n');
      await page.click('#ctl-run');
      await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
        && /^Ran/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
      check(true, `scratch.html: a Run finishes (${await page.textContent('#scratch-status')})`, null);
      check(bad.length === 0, 'scratch.html: no same-origin 404s', bad);
      check(pageErrors(logs).length === 0, 'scratch.html: no page errors', pageErrors(logs));
      await close();
    }
    // stage.html with no Rive runtime (the CDN is unreachable): a message, no error
    {
      const { page, logs, bad, close } = await visit('/stage.html');
      const msg = (await page.textContent('#stage-error')) || '';
      check(await page.isVisible('#stage-error') && /couldn't load/.test(msg), 'stage.html, no runtime: says the player could not load', msg);
      check(bad.length === 0, 'stage.html: no same-origin 404s', bad);
      check(pageErrors(logs).length === 0, 'stage.html: no page errors', pageErrors(logs));
      await close();
    }
    // stage.html with the runtime but no kit scene in this build: a message instead of a broken canvas. Its one
    // HEAD request for the scene is the check itself; nothing else may 404.
    {
      const { page, logs, bad, close } = await visit('/stage.html?p=001', (ctx) => ctx.route('https://cdn.jsdelivr.net/npm/@rive-app/**',
        (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: RIVE_STUB })));
      await page.waitForSelector('#stage-error:not([hidden])', { timeout: 10000 }).catch(() => {});
      const msg = (await page.textContent('#stage-error')) || '';
      check(/isn't part of this build/.test(msg), 'stage.html?p=001, no scene: says so', msg);
      check(!(await page.evaluate(() => window.riveStubUsed)), 'the player is not started without its scene', null);
      const others = bad.filter((b) => b !== '404 HEAD /stage/kit-001.riv');
      check(others.length === 0, 'stage.html?p=001: no same-origin 404s besides the scene check', bad);
      check(pageErrors(logs).length === 0, 'stage.html?p=001: no page errors', pageErrors(logs));
      await close();
    }
  } catch (e) {
    failures.push(String(e));
    console.log('ERROR', e);
  }
  if (failures.length) {
    console.log(`\n${failures.length} FAILED`);
    process.exit(1);
  }
  console.log('\nall pages checks passed');
})();
