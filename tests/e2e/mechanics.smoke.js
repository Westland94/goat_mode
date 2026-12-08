// Scratch Pad run mechanics: the first-Run boot status, Stop (idle vs a stalled run), the Play speed control,
// keyboard stepping, and what a run that takes too long shows.
// node tests/e2e/mechanics.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const DONE = /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/;
async function settled(page, timeout = 120000) {
  await page.waitForFunction((re) => !document.getElementById('ctl-run').disabled
    && new RegExp(re).test(document.getElementById('scratch-status').textContent), DONE.source, { timeout });
  return page.textContent('#scratch-status');
}
async function run(page, code) {
  await page.fill('#scratch-code', code);
  const t0 = Date.now();
  await page.click('#ctl-run');
  const status = await settled(page);
  return { status: status.trim(), ms: Date.now() - t0 };
}
const stepNo = async (page) => (await page.textContent('#scratch-stepno')).split('/').map((s) => Number(s.trim()));
const restarts = (page) => page.evaluate(() => window.goatShimInfo.stats.restarts);

const LOOP_300 = 't = 0\nfor i in range(150):\n    t += i\n';   // 302 steps
const SLOW_STEPS = 'for i in range(100):\n    x = sum(range(2000000))\n';
const STALL = 'x = sum(range(10**9))\n';

(async () => {
  let failed = false;
  // 1. The first Run waits for Python to boot, and says so. Run is clicked right after load, before the idle pre-boot.
  {
    const { page, logs, close } = await openPage('/scratch.html');
    try {
      await page.evaluate(() => {
        window.seenStatus = [];
        new MutationObserver(() => window.seenStatus.push(document.getElementById('scratch-status').textContent))
          .observe(document.getElementById('scratch-status'), { childList: true, characterData: true, subtree: true });
      });
      await page.fill('#scratch-code', 'x = 1\n');
      await page.click('#ctl-run');
      const first = (await page.textContent('#scratch-status')).trim();
      check(first === 'Starting Python (first run only, a few seconds)…', 'first Run: "Starting Python (first run only, a few seconds)…"', first);
      const t0 = Date.now();
      const done = (await settled(page)).trim();
      const seen = await page.evaluate(() => window.seenStatus);
      const iStart = seen.indexOf('Starting Python (first run only, a few seconds)…'), iRun = seen.lastIndexOf('Running…');
      check(done === 'Ran 1 step.' && iRun > iStart && iStart >= 0, 'then "Running…", then "Ran 1 step."', { seen, done });
      console.log(`     first Run finished ${Date.now() - t0} ms after the click`);

      // 2. Stop with nothing running keeps the worker: the next Run is fast
      const r0 = await restarts(page);
      await page.click('#ctl-stop');
      check((await restarts(page)) === r0, 'idle Stop: the worker is not restarted', await restarts(page));
      const again = await run(page, 'x = 1\n');
      check(again.status === 'Ran 1 step.' && again.ms < 300, `Run after an idle Stop takes < 300 ms (${again.ms} ms)`, again);

      // 3. Stop during a run that stalls on one line kills it, and the next Run works
      await page.fill('#scratch-code', STALL);
      await page.click('#ctl-run');
      await page.waitForTimeout(400);
      const r1 = await restarts(page);
      const t1 = Date.now();
      await page.click('#ctl-stop');
      const stopped = (await page.textContent('#scratch-status')).trim();
      check((await restarts(page)) === r1 + 1 && /^Stopped\./.test(stopped) && !(await page.isDisabled('#ctl-run')),
        `Stop during a stall restarts the worker at once (${Date.now() - t1} ms)`, { stopped });
      const after = await run(page, 'y = 2\n');
      check(after.status === 'Ran 1 step.', `the next Run works (${after.ms} ms, including the fresh worker's boot)`, after);
      check(!logs.some((l) => l.startsWith('PAGEERR')), 'no page errors', logs.filter((l) => l.startsWith('PAGEERR')));
    } catch (e) { console.log('FAIL', e); failed = true; } finally { await close(); }
  }

  // The rest on a page whose worker pre-booted while the page sat idle
  const { page, logs, close } = await openPage('/scratch.html');
  try {
    await page.waitForFunction(() => window.goatShimInfo && window.goatShimInfo.ready, null, { timeout: 120000 });
    check(true, 'the worker pre-boots on an idle page (no Run clicked)');
    await page.evaluate(() => { window.seenStatus = []; new MutationObserver(() => window.seenStatus.push(document.getElementById('scratch-status').textContent)).observe(document.getElementById('scratch-status'), { childList: true, characterData: true, subtree: true }); });
    const warm = await run(page, 'x = 1\n');
    const seen = await page.evaluate(() => window.seenStatus);
    check(warm.status === 'Ran 1 step.' && !seen.some((t) => t.startsWith('Starting Python')), `pre-booted: the first Run never says "Starting Python" (${warm.ms} ms)`, seen);

    // 4. one line that stalls: the 2 s kill, with a card that says why there are no steps
    const stall = await run(page, STALL);
    const stallCard = await page.evaluate(() => { const c = document.getElementById('scratch-stall-card'); return c && c.textContent; });
    check(/^Stopped after 2 seconds/.test(stall.status) && !!stallCard && stallCard.includes('Python was still busy on one line after 2 seconds (it never got to the next line), so the run was stopped.')
      && stallCard.includes('sum(range(10**9))'), 'one-line stall: the busy-on-one-line card', { stall, stallCard });
    check((await page.inputValue('#scratch-code')) === STALL, 'one-line stall: the code stays in the editor', await page.inputValue('#scratch-code'));

    // 5. slow but stepping: stopped by the worker's 1.5 s budget, with the steps it got through
    const slow = await run(page, SLOW_STEPS);
    const [k, n] = await stepNo(page);
    const timeCard = await page.evaluate(() => { const c = document.getElementById('scratch-time-card'); return c && c.textContent; });
    check(/^Stopped after 1\.5 seconds at step \d+ — scrub back to watch\.$/.test(slow.status) && n > 2 && k === n,
      `slow steps: stopped at the time limit with ${n} steps, frozen on the last (${slow.ms} ms)`, { slow, k, n });
    check(!!timeCard && timeCard.startsWith(`Stopped after 1.5 seconds at step ${n} — scrub back to watch.`), 'slow steps: the time-limit card', timeCard);
    await page.click('#ctl-back');
    check((await stepNo(page))[0] === n - 1, 'slow steps: can scrub back', await stepNo(page));

    // 6. speed control: remembered, applies at once, Fast plays 300 steps in < 15 s
    check((await page.inputValue('#ctl-speed')) === '1', 'speed defaults to 1×', await page.inputValue('#ctl-speed'));
    await page.selectOption('#ctl-speed', 'fast');
    check((await page.evaluate(() => localStorage.getItem('goat-scratch-speed'))) === 'fast', 'speed saved in localStorage', null);
    await page.reload();
    check((await page.inputValue('#ctl-speed')) === 'fast', 'speed remembered after a reload', await page.inputValue('#ctl-speed'));
    const loop = await run(page, LOOP_300);
    check(loop.status === 'Ran 302 steps.', 'a 302-step run', loop);
    let t0 = Date.now();
    await page.click('#ctl-play');
    await page.waitForFunction(() => document.getElementById('ctl-play').textContent === 'Play', null, { timeout: 60000 });
    let ms = Date.now() - t0;
    check((await stepNo(page))[0] === 302 && ms < 15000, `Fast plays all 302 steps in < 15 s (${ms} ms)`, { ms, at: await stepNo(page) });

    await page.selectOption('#ctl-speed', '0.5');
    await page.click('#ctl-play');   // at the end: starts over from step 1
    await page.waitForTimeout(1200);
    const slowAt = (await stepNo(page))[0];
    await page.selectOption('#ctl-speed', 'fast');
    await page.waitForTimeout(600);
    const fastAt = (await stepNo(page))[0];
    check(slowAt <= 3 && fastAt - slowAt >= 8, `a speed change during Play applies at once (0.5×: step ${slowAt} after 1.2 s; Fast: +${fastAt - slowAt} in 0.6 s)`, { slowAt, fastAt });
    await page.click('#ctl-play');   // pause

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Home');
    t0 = Date.now();
    await page.click('#ctl-play');
    await page.waitForFunction(() => document.getElementById('ctl-play').textContent === 'Play', null, { timeout: 60000 });
    ms = Date.now() - t0;
    check((await stepNo(page))[0] === 302 && ms < 15000, `Fast with reduced motion plays to the end (${ms} ms)`, ms);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // 7. keyboard shortcuts (focus outside the editor)
    await page.selectOption('#ctl-speed', '0.5');
    await page.click('#scratch-title');
    await page.keyboard.press('Home');
    check((await stepNo(page))[0] === 1, 'Home: first step', await stepNo(page));
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    check((await stepNo(page))[0] === 3, '→ →: step 3', await stepNo(page));
    await page.keyboard.press('ArrowLeft');
    check((await stepNo(page))[0] === 2, '←: step 2', await stepNo(page));
    await page.keyboard.press('End');
    check((await stepNo(page))[0] === 302, 'End: last step', await stepNo(page));
    await page.keyboard.press('Home');
    await page.keyboard.press('Space');
    check((await page.textContent('#ctl-play')) === 'Pause', 'Space: plays', await page.textContent('#ctl-play'));
    await page.keyboard.press('Space');
    check((await page.textContent('#ctl-play')) === 'Play', 'Space again: pauses', await page.textContent('#ctl-play'));
    const focusedTag = () => page.evaluate(() => document.activeElement.tagName);
    check((await focusedTag()) === 'BODY', 'Space above was pressed with focus on the page body', await focusedTag());
    // Space on a focused button keeps its native meaning: it presses that button, once, and never starts Play
    await page.keyboard.press('Home');
    await page.focus('#ctl-fwd');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const fwd = { at: (await stepNo(page))[0], play: await page.textContent('#ctl-play') };
    check(fwd.at === 2 && fwd.play === 'Play', 'Space on the focused Step forward button: exactly one step, no Play', fwd);
    // ←/→ still step while a button has focus (buttons don't use them)
    await page.keyboard.press('ArrowRight');
    check((await stepNo(page))[0] === 3, '→ with a button focused: steps', await stepNo(page));
    await page.focus('#ctl-play');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const p1 = await page.textContent('#ctl-play');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const p2 = await page.textContent('#ctl-play');
    check(p1 === 'Pause' && p2 === 'Play', 'Space on the focused Play button: toggles exactly once per press', { p1, p2 });
    // a type-picker radio responds to Space (and Play doesn't start)
    await page.focus('#type-string');
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    const radio = { checked: await page.getAttribute('#type-string', 'aria-checked'), play: await page.textContent('#ctl-play') };
    check(radio.checked === 'true' && radio.play === 'Play', 'Space on a focused type-picker button picks it, no Play', radio);
    await page.focus('#type-list'); await page.keyboard.press('Space');
    check((await page.getAttribute('#type-list', 'aria-checked')) === 'true', 'Space picks List again', null);
    if (!(await page.evaluate(() => !!window.scratchRun))) await run(page, LOOP_300);   // picking a type may clear the run
    await page.click('#scratch-title');
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight');
    // not inside the code box: arrows move the caret, Space types a space
    const code = await page.inputValue('#scratch-code');
    await page.focus('#scratch-code');
    await page.evaluate(() => { const ta = document.getElementById('scratch-code'); ta.setSelectionRange(0, 0); });
    await page.keyboard.press('End'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Space');
    const edited = await page.inputValue('#scratch-code');
    check((await stepNo(page))[0] === 2 && (await page.textContent('#ctl-play')) === 'Play' && edited === code.replace('t = 0', 't =  0'),
      'in the code box the shortcuts do not fire (Space types)', { step: await stepNo(page), edited });
    const hint = (await page.textContent('#scratch-shortcuts')).trim();
    check(hint === '← → step · Space play · Home/End' && await page.isVisible('#scratch-shortcuts'), 'shortcut hint shown by the controls (mouse + keyboard)', hint);
    check(!logs.some((l) => l.startsWith('PAGEERR')), 'no page errors', logs.filter((l) => l.startsWith('PAGEERR')));
  } catch (e) { console.log('FAIL', e); failed = true; } finally { await close(); }

  // 8. the shortcut hint is hidden on a touch-only phone, shown with a mouse
  {
    const { page: phone, close: closePhone } = await openPage('/scratch.html', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const touch = await phone.evaluate(() => ({ coarse: matchMedia('(hover: none) and (pointer: coarse)').matches, shown: !!document.getElementById('scratch-shortcuts').offsetParent }));
      check(touch.coarse && !touch.shown, 'touch-only phone: the shortcut hint is hidden', touch);
    } catch (e) { console.log('FAIL', e); failed = true; } finally { await closePhone(); }
  }

  if (failures.length || failed) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
  console.log('\nall mechanics checks passed');
})();
