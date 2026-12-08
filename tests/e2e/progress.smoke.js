// Progress storage smoke test: the stored attempts are capped at the most recent 300 (every item kept), and a
// failed localStorage save shows a dismissible banner instead of throwing.
// node tests/e2e/progress.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const ATTEMPT = { problem_id: '001', mode: 'teach', hints_used: 0, predictions: [] };
const attempt = (page) => page.evaluate(async (b) => {
  const r = await window.goatShim('/api/attempt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, json: await r.json() };
}, ATTEMPT);

(async () => {
  const { page, logs, close } = await openPage('/index.html');
  try {
    // 1. 350 stored attempts over 50 problems: one more attempt stores the latest 300, and every item
    await page.evaluate(() => {
      const attempts = [], items = {};
      for (let i = 0; i < 350; i++) {
        const pid = String(1 + (i % 50)).padStart(3, '0');
        attempts.push({ problem_id: pid, date: '2026-01-01', n: i });
        items[pid] = { ladder: 0, next_recheck: '2026-01-02', closed: false, closed_on: null };
      }
      localStorage.setItem('goat-progress', JSON.stringify({ attempts, items }));
    });
    await page.reload();
    await page.waitForFunction(() => typeof window.goatShim === 'function', null, { timeout: 60000 });
    await page.evaluate(() => window.goatShimInfo.booted);
    const res = await attempt(page);
    check(res.status === 200, 'attempt answered', res);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('goat-progress')));
    check(stored.attempts.length === 300, 'stored attempts capped at 300', stored.attempts.length);
    check(stored.attempts[0].n === 51 && stored.attempts[298].n === 349 && stored.attempts[299].problem_id === '001',
      'the most recent ones are kept, the new attempt last', [stored.attempts[0], stored.attempts[299]]);
    check(Object.keys(stored.items).length === 50, 'every item is kept', Object.keys(stored.items).length);
    check(!(await page.locator('#save-error-banner').count()), 'no banner while saving works', null);

    // 2. setItem throws (quota): the call still resolves, a banner says progress wasn't saved, Dismiss removes it
    await page.evaluate(() => {
      Storage.prototype.setItem = function () { throw new DOMException('quota', 'QuotaExceededError'); };
    });
    const res2 = await attempt(page);
    check(res2.status === 200, 'attempt still answered when the save throws', res2.status);
    const banner = page.locator('#save-error-banner');
    await banner.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    check(await banner.isVisible(), 'save-error banner visible', null);
    const text = (await banner.textContent()) || '';
    check(/couldn't be saved/.test(text), 'banner says progress could not be saved', text);
    const inMemory = await page.evaluate(() => window.goatShimInfo.progress.attempts.length);
    check(inMemory === 300, 'progress kept in memory (capped)', inMemory);
    await page.click('#save-error-dismiss');
    check(!(await banner.count()), 'Dismiss removes the banner', null);
    const pageErrors = logs.filter((l) => l.startsWith('PAGEERR'));
    check(pageErrors.length === 0, 'no page errors', pageErrors);
  } catch (e) {
    failures.push(String(e));
    console.log('ERROR', e);
  } finally {
    await close();
  }
  if (failures.length) {
    console.log(`\n${failures.length} FAILED`);
    process.exit(1);
  }
  console.log('\nall progress checks passed');
})();
