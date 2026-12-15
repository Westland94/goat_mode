// Scratch Pad layout smoke test, by measurement on the real page. While stepping, the current code line, the whole
// stage structure, the Step forward button and the Variables table are all inside the window at once, and stepping
// never scrolls the page. On a phone the controls row stays on screen while the page scrolls. Editing the code
// after a run keeps the run (marked stale) and the editor's undo history.
// node tests/e2e/layout.smoke.js   (exit code 1 on failure; SHOTS=<dir> saves screenshots)
const path = require('path');
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}
const SHOTS = process.env.SHOTS;
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);

const LIST = {
  type: 'list', input: '3, 1, 4, 1, 5, 9, 2, 6', step: 6, stage: '#scratch-cells',
  code: 'nums = [3, 1, 4, 1, 5, 9, 2, 6]\nl, r = 0, len(nums) - 1\nwhile l < r:\n    nums[l], nums[r] = nums[r], nums[l]\n    l += 1\n    r -= 1\nprint(nums)',
};
const GRAPH = {
  type: 'graph', input: 'a->b, b->c, c->a, a->d', step: 8, stage: '#scratch-graph',
  code: 'graph = {"a": ["b","d"], "b": ["c"], "c": ["a"], "d": []}\nseen = set()\ndef dfs(node):\n    seen.add(node)\n    for nxt in graph[node]:\n        if nxt not in seen:\n            dfs(nxt)\ndfs("a")\nprint(seen)',
};

async function settled(page) {
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}

// paste the input (the real paste path: the input's paste handler), then put the program in the editor and Run
async function prepare(page, c) {
  await page.click(`#type-${c.type}`);
  await page.focus('#scratch-input');
  await page.evaluate((t) => { const i = document.getElementById('scratch-input'); i.value = t; i.dispatchEvent(new Event('paste')); }, c.input);
  await page.waitForFunction(() => document.querySelector('#scratch-cells, #scratch-graph'));
  await page.fill('#scratch-code', c.code);
  await page.click('#ctl-run');
  return settled(page);
}

// bounding boxes in viewport coordinates; the code line is also clipped by the code box it scrolls in
const measure = (page, stageSel) => page.evaluate((sel) => {
  const box = (n) => { if (!n) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
  const ta = document.getElementById('scratch-code');
  return {
    vw: innerWidth, vh: innerHeight, scrollY: Math.round(scrollY),
    line: box(document.querySelector('#scratch-backdrop .sp-bline.cur, #scratch-backdrop .sp-bline.stop')),
    codeBox: box(ta),
    stage: box(document.querySelector(sel)),
    fwd: box(document.getElementById('ctl-fwd')),
    vars: box(document.querySelector('#scratch-vars-body .vars')),
    stepno: document.getElementById('scratch-stepno').textContent.trim(),
  };
}, stageSel);
const inside = (b, o) => !!b && b.top >= o.top && b.bottom <= o.bottom && b.left >= o.left && b.right <= o.right;

async function desktopCase(vp, c) {
  const { page, logs, close } = await openPage('/scratch.html', { viewport: vp });
  const tag = `${vp.width}x${vp.height} ${c.type}`;
  try {
    const st = await prepare(page, c);
    check(/^Ran \d+ steps\.$/.test(st.trim()), `${tag}: ran`, st);
    const scrolls = [];
    for (let i = 1; i < c.step; i++) {
      const before = await page.evaluate(() => scrollY);
      await page.click('#ctl-fwd');
      scrolls.push([before, await page.evaluate(() => scrollY)]);
    }
    await page.waitForTimeout(500);   // the step's motion settles
    const m = await measure(page, c.stage);
    console.log(`     ${tag} step ${m.stepno}: scrollY ${JSON.stringify(scrolls)} line ${JSON.stringify(m.line)} stage ${JSON.stringify(m.stage)} fwd ${JSON.stringify(m.fwd)} vars ${JSON.stringify(m.vars)}`);
    // a graph traversal steps by events (with its caption above the map); anything else by lines
    check(m.stepno.startsWith(`${c.step} /`) || m.stepno.startsWith(`Event ${c.step} of`), `${tag}: at step ${c.step}`, m.stepno);
    check(scrolls.every(([a, b]) => a === b), `${tag}: Step forward never scrolled the page`, scrolls);
    const view = { top: 0, left: 0, bottom: m.vh, right: m.vw };
    check(inside(m.line, view) && inside(m.line, m.codeBox), `${tag}: the current code line is in view`, [m.line, m.codeBox]);
    check(inside(m.stage, view), `${tag}: the whole stage structure is in view`, m.stage);
    check(inside(m.fwd, view), `${tag}: Step forward is in view`, m.fwd);
    check(inside(m.vars, view), `${tag}: the Variables table is in view`, m.vars);
    await shot(page, `layout-${vp.width}x${vp.height}-${c.type}`);
  } catch (e) {
    check(false, `${tag}: no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, `${tag}: no page errors`, errs);
    await close();
  }
}

async function phoneCase() {
  const vp = { width: 390, height: 844 };
  const { page, logs, close } = await openPage('/scratch.html', { viewport: vp });
  try {
    await prepare(page, LIST);
    const max = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    check(max > 0, 'phone: the page scrolls', max);
    for (const y of [0, Math.round(max / 2), max]) {
      await page.evaluate((v) => window.scrollTo(0, v), y);
      const r = await page.evaluate(() => { const b = document.getElementById('scratch-controls').getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), scrollY: Math.round(scrollY) }; });
      console.log(`     phone scrollY ${r.scrollY}: controls row ${r.top}–${r.bottom} of ${vp.height}`);
      check(r.top >= 0 && r.bottom <= vp.height, `phone: controls visible at scrollY ${r.scrollY}`, r);
      const before = await page.evaluate(() => scrollY);
      const k0 = await page.textContent('#scratch-stepno');
      await page.click('#ctl-fwd');
      const after = await page.evaluate(() => scrollY);
      check(before === after && (await page.textContent('#scratch-stepno')) !== k0, `phone: Step forward works at scrollY ${r.scrollY} without scrolling`, [before, after]);
      await shot(page, `layout-390x844-scroll${r.scrollY}`);
    }
    // the stacking order on a phone: input, stage, Variables, controls, code, Output, call stack
    const order = await page.evaluate(() => ['scratch-in', 'scratch-stage', 'scratch-vars', 'scratch-controls', 'scratch-editor', 'scratch-output']
      .map((id) => [id, document.getElementById(id).getBoundingClientRect().top + scrollY]));
    check(order.every((x, i) => i === 0 || x[1] > order[i - 1][1]), 'phone: one column in order input, stage, Variables, controls, code, Output', order);
  } catch (e) {
    check(false, `phone: no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'phone: no page errors', errs);
    await close();
  }
}

// editing after a run: the run stays (stepping still works), the highlight dims, the stale line shows, undo works
async function editCase() {
  const { page, logs, close } = await openPage('/scratch.html', { viewport: { width: 1280, height: 720 } });
  try {
    await prepare(page, LIST);
    await page.click('#ctl-fwd'); await page.click('#ctl-fwd');
    const same = await page.evaluateHandle(() => document.getElementById('scratch-code'));
    check(await page.isHidden('#scratch-stale'), 'edit: no stale note right after Run', null);
    await page.click('#scratch-code');
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\nprint("more")');
    const s = await page.evaluate(() => ({
      stale: !document.getElementById('scratch-stale').hidden, text: document.getElementById('scratch-stale').textContent,
      dim: document.getElementById('scratch-codebox').classList.contains('stale'),
      run: !!window.scratchRun, cells: document.querySelectorAll('#scratch-cells .sp-cell').length,
      vars: document.querySelectorAll('#scratch-varlist tr').length, step: document.getElementById('scratch-stepno').textContent,
      lines: document.querySelectorAll('#scratch-backdrop .sp-bline').length, gutter: document.querySelectorAll('#scratch-gutter .sp-gl').length,
    }));
    check(s.stale && s.text === 'Code changed since this run — Run (Ctrl+Enter) to update.', 'edit: the stale note shows', s);
    check(s.dim && s.run && s.cells === 8 && s.vars > 0 && s.step.startsWith('3 /'), 'edit: the run, stage and variables stay; the highlight dims', s);
    check(s.lines === 8 && s.gutter === 8, 'edit: backdrop and gutter follow the edit (8 lines)', s);
    await page.click('#ctl-fwd');
    check((await page.textContent('#scratch-stepno')).startsWith('4 /'), 'edit: stepping still works on the old run', await page.textContent('#scratch-stepno'));
    check(await page.evaluate((t) => t === document.getElementById('scratch-code'), same), 'edit: the textarea was never replaced', null);
    await page.click('#scratch-code');
    for (let i = 0; i < 20 && (await page.inputValue('#scratch-code')) !== LIST.code; i++) await page.keyboard.press('Control+z');
    check((await page.inputValue('#scratch-code')) === LIST.code, 'edit: Ctrl+Z undoes back to the run\'s code', await page.inputValue('#scratch-code'));
    check(await page.isHidden('#scratch-stale'), 'edit: undoing back to the run\'s code clears the stale note', null);
    await page.keyboard.press('Control+Enter');
    await settled(page);
    check(await page.isHidden('#scratch-stale') && (await page.textContent('#scratch-stepno')).startsWith('1 /'), 'edit: Ctrl+Enter re-runs', await page.textContent('#scratch-stepno'));
    await page.click('#ctl-stop');
    check(await page.evaluate(() => !window.scratchRun && !document.querySelector('#scratch-backdrop .cur')), 'edit: Stop clears the run and the highlight', null);
    check(await page.evaluate(() => !document.getElementById('scratch-edit') && !document.getElementById('scratch-listing')), 'edit: no read-only listing / Edit code button', null);
    // long code with a wrapped line: the current line scrolls into view inside the code box, never the page;
    // gutter numbers line up with their (wrapped) lines
    const long = `x = 0\nnote = "${'a long line that wraps '.repeat(8)}"\n` + Array.from({ length: 60 }, (_, i) => `x += ${i}`).join('\n') + '\nprint(x)';
    await page.fill('#scratch-code', long);
    await page.click('#ctl-run');
    await settled(page);
    const y0 = await page.evaluate(() => scrollY);
    await page.evaluate(() => { const s = document.getElementById('scratch-scrub'); s.value = '55'; s.dispatchEvent(new Event('input')); });
    const L = await page.evaluate(() => {
      const ta = document.getElementById('scratch-code'), cur = document.querySelector('#scratch-backdrop .sp-bline.cur');
      const t = ta.getBoundingClientRect(), c = cur.getBoundingClientRect();
      const g = [...document.querySelectorAll('#scratch-gutter .sp-gl')], b = [...document.querySelectorAll('#scratch-backdrop .sp-bline')];
      return { line: Number(cur.dataset.line), inBox: c.top >= t.top && c.bottom <= t.bottom, scrolled: ta.scrollTop > 0, y: scrollY,
        wrapped: b[1].offsetHeight > b[0].offsetHeight * 1.5,
        aligned: b.every((d, k) => Math.abs(d.getBoundingClientRect().top - g[k].getBoundingClientRect().top) < 1.5) };
    });
    check(L.line === 56 && L.inBox && L.scrolled && L.y === y0, 'long code: the current line scrolls into view inside the code box, the page stays', [L, y0]);
    check(L.wrapped && L.aligned, 'long code: a wrapped line; gutter numbers line up with the lines', L);
    await shot(page, 'layout-1280x720-longcode');
  } catch (e) {
    check(false, `edit: no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'edit: no page errors', errs);
    await close();
  }
}

(async () => {
  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    for (const c of [LIST, GRAPH]) await desktopCase(vp, c);
  }
  await phoneCase();
  await editCase();
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nlayout smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
