// Scratch Pad smoke test: boots the real page (Pyodide in the worker) and runs two programs.
// node tests/e2e/scratch.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

async function run(page, code) {
  await page.evaluate(() => { const e = document.getElementById('scratch-edit'); if (e && !e.hidden) e.click(); });
  await page.fill('#scratch-code', code);
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}

async function toLastStep(page) {
  for (let i = 0; i < 1000; i++) {
    const [k, n] = (await page.textContent('#scratch-stepno')).split('/').map((s) => Number(s.trim()));
    if (k >= n) return;
    await page.click('#ctl-fwd');
  }
}

(async () => {
  const { page, logs, close } = await openPage('/scratch.html');
  try {
    // 1. a two-line program: status, then the Output box on the last step
    const status = await run(page, 'x = 1\nprint(x)\n');
    check(status.trim() === 'Ran 2 steps.', 'x = 1 / print(x): status "Ran 2 steps."', status);
    await toLastStep(page);
    check((await page.textContent('#scratch-stepno')).trim() === '2 / 2', 'stepped to the last step', await page.textContent('#scratch-stepno'));
    const out = await page.evaluate(() => ({ hidden: document.getElementById('scratch-output').hidden, text: document.getElementById('scratch-stdout').textContent }));
    check(!out.hidden && out.text === '1', 'Output shows 1 on the last step', out);

    // 2. a pasted list: the stage draws one cell per value, before and during the run
    await page.evaluate(() => { const e = document.getElementById('scratch-edit'); if (e && !e.hidden) e.click(); });
    await page.click('#type-list');
    await page.fill('#scratch-input', '3, 1, 4');
    await page.press('#scratch-input', 'Enter');
    const pasted = await page.locator('#scratch-cells .sp-cell').count();
    check(pasted === 3, 'pasted 3, 1, 4: stage has 3 cells', pasted);
    const listStatus = await run(page, 'nums = [3, 1, 4]\nfor i in range(len(nums)):\n    nums[i] = nums[i] * 2\nprint(nums)\n');
    check(/^Ran \d+ steps\.$/.test(listStatus.trim()), 'list program ran', listStatus);
    await page.click('#ctl-fwd');
    const during = await page.locator('#scratch-cells .sp-cell').count();
    check(during === 3, 'list program: stage has 3 cells while stepping', during);
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nscratch smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
