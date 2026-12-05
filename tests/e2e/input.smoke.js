// Scratch Pad input smoke test: the input box never destroys the code, list input parses like Python, a renamed
// variable drives the stage, and graph input takes int nodes / a-b / lone nodes.
// node tests/e2e/input.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

async function settled(page) {
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}

async function editMode(page) {
  await page.evaluate(() => { const e = document.getElementById('scratch-edit'); if (e && !e.hidden) e.click(); });
}

// types `input` for `type` and presses Enter; returns the editor text, the fix-it (or null), the cells and the status
async function enter(page, type, input) {
  await page.click(`#type-${type}`);
  await page.fill('#scratch-input', input);
  await page.press('#scratch-input', 'Enter');
  return page.evaluate(() => {
    const fix = document.getElementById('scratch-fixit');
    return { code: document.getElementById('scratch-code').value, fix: fix.hidden ? null : fix.textContent,
      cells: [...document.querySelectorAll('#scratch-cells .sp-val')].map((c) => c.textContent),
      status: document.getElementById('scratch-status').textContent };
  });
}

const listHead = (page) => page.evaluate(() => { const h = document.getElementById('scratch-list-head'); return h ? h.textContent : null; });
const cellValues = (page) => page.evaluate(() => [...document.querySelectorAll('#scratch-cells .sp-val')].map((c) => c.textContent));

(async () => {
  const { page, logs, close } = await openPage('/scratch.html');
  try {
    // (a) the input box replaces just the nums line; the rest of the code stays; Ctrl+Z in the editor undoes it
    const custom = 'total = 0\nnums = [1, 2]\nfor v in nums:\n    total += v\nprint(total)\n';
    await page.fill('#scratch-code', custom);
    const a1 = await enter(page, 'list', '5, 9, 2');
    check(a1.code === custom.replace('nums = [1, 2]', 'nums = [5, 9, 2]'), 'custom code: only the nums line changes', a1.code);
    check(a1.status === 'Updated line 2: nums = [5, 9, 2]', 'custom code: status names the updated line', a1.status);
    await page.click('#scratch-code');
    await page.keyboard.press('Control+z');
    check((await page.inputValue('#scratch-code')) === custom, 'Ctrl+Z in the editor restores the old nums line', await page.inputValue('#scratch-code'));
    await page.fill('#scratch-code', 'print("hi")\n');
    const a2 = await enter(page, 'list', '4, 2');
    check(a2.code === 'nums = [4, 2]\nprint("hi")\n' && a2.status === 'Added line 1: nums = [4, 2]', 'code without nums: the definition goes in as line 1', a2);
    const a3 = await enter(page, 'list', '8');
    check(a3.code === 'nums = [8]\nprint("hi")\n', 'entering again replaces that line, not the code', a3.code);
    await page.fill('#scratch-code', '');
    const a4 = await enter(page, 'list', '1, 2');
    const a5 = await enter(page, 'list', '3');
    check(a4.code === 'nums = [1, 2]\n' && a5.code === 'nums = [3]\n', 'empty editor / only the generated line: replaced as before', [a4.code, a5.code]);
    await page.fill('#scratch-code', 'nums = [\n    1,\n    2,\n]\nprint(nums)\n');
    const a6 = await enter(page, 'list', '7, 8');
    check(a6.code === 'nums = [7, 8]\nprint(nums)\n', 'a nums literal over several lines is replaced whole', a6.code);
    await page.fill('#scratch-code', 'print(1)\n');
    await page.click('#type-list');
    await page.fill('#scratch-input', '6, 5');
    await page.click('#scratch-parse');
    check((await page.inputValue('#scratch-code')) === 'nums = [6, 5]\nprint(1)\n', '"Show it" keeps the code too', await page.inputValue('#scratch-code'));

    // (b) list input parses as Python
    await page.fill('#scratch-code', '');
    const cases = [
      ['[3, 1, 4]', 'nums = [3, 1, 4]', ['3', '1', '4']],
      ["'a', \"b\"", "nums = ['a', 'b']", ["'a'", "'b'"]],
      ['True, None, 2', 'nums = [True, None, 2]', ['True', 'None', '2']],
      ['[[1, 2], [3]]', 'nums = [[1, 2], [3]]', ['[1, 2]', '[3]']],
      ["'a,b', don't, 007", "nums = ['a,b', \"don't\", '007']", ["'a,b'", '"don\'t"', "'007'"]],
      ['[-1.5, 2e3, "x\\ty", false, null]', "nums = [-1.5, 2e3, 'x\\ty', False, None]", ['-1.5', '2e3', "'x\\ty'", 'False', 'None']],
    ];
    for (const [inp, def, cells] of cases) {
      const r = await enter(page, 'list', inp);
      check(r.fix === null && r.code === def + '\n' && JSON.stringify(r.cells) === JSON.stringify(cells), `list input ${inp} → ${def}`, r);
    }
    for (const [inp, re] of [['[1, 2', /never closed/], ['[1, 2], [3]', /one \[ \]/], ['[007]', /quote it/], ['[foo]', /put quotes around text/], ["'abc, d", /never closed/]]) {
      const r = await enter(page, 'list', inp);
      check(r.fix !== null && re.test(r.fix) && r.code === "nums = [-1.5, 2e3, 'x\\ty', False, None]\n", `malformed ${inp}: a fix-it, the code untouched`, r);
    }
    const tooMany = await enter(page, 'list', `[${Array.from({ length: 26 }, (_, i) => i).join(', ')}]`);
    check(/26 values/.test(tooMany.fix || ''), 'the 25-value cap applies to a list literal', tooMany.fix);
    // round trip: the definition is the value the user meant
    await enter(page, 'list', "[1, 'a b', True, None, [2.5]]");
    await page.fill('#scratch-code', (await page.inputValue('#scratch-code')) + "print(nums == [1, 'a b', True, None, [2.5]], type(nums[2]).__name__)\n");
    await page.click('#ctl-run');
    await settled(page);
    await page.evaluate(() => { const s = document.getElementById('scratch-scrub'); s.value = s.max; s.dispatchEvent(new Event('input')); });
    check((await page.textContent('#scratch-stdout')) === 'True bool', 'the generated definition round-trips in Python', await page.textContent('#scratch-stdout'));

    // (c) code that renames the pasted list: the stage follows arr, not the frozen paste
    await editMode(page);
    await enter(page, 'list', '3, 1, 4');
    await page.fill('#scratch-code', 'arr = [3, 1, 4]\nfor i in range(len(arr)):\n    arr[i] = arr[i] * 10\nprint(arr)\n');
    await page.click('#ctl-run');
    await settled(page);
    const heads = [], vals = [];
    for (let i = 0; i < 50; i++) {
      heads.push(await listHead(page)); vals.push((await cellValues(page)).join(','));
      if (await page.isDisabled('#ctl-fwd')) break;
      await page.click('#ctl-fwd');
    }
    check(heads.every((h) => h && h.startsWith('arr ')), 'renamed list: the stage head names arr at every step', heads);
    check(vals[0] === '3,1,4' && vals[vals.length - 1] === '30,10,40' && new Set(vals).size >= 4, 'renamed list: the boxes change as arr changes', vals);
    // code that uses no list at all: no stale paste on the stage
    await editMode(page);
    await page.fill('#scratch-code', 'x = 1\ny = x + 1\n');
    await page.click('#ctl-run');
    await settled(page);
    const noList = { head: await listHead(page), cells: await cellValues(page) };
    check(noList.cells.length === 0 && /^nums isn't a list at this step/.test(noList.head || ''), 'code without a list: the stage says so instead of showing the paste', noList);
    // code that binds the pasted name to a non-list: the factual head at every step, never the paste
    const allHeads = async () => {
      while (!(await page.isDisabled('#ctl-back'))) await page.click('#ctl-back');
      const out = [];
      for (let i = 0; i < 50; i++) {
        out.push({ head: await listHead(page), cells: (await cellValues(page)).length });
        if (await page.isDisabled('#ctl-fwd')) break;
        await page.click('#ctl-fwd');
      }
      return out;
    };
    await editMode(page);
    await enter(page, 'list', '3, 1, 4');
    await page.fill('#scratch-code', 'nums = 5\nprint(nums)\n');
    await page.click('#ctl-run');
    await settled(page);
    const five = await allHeads();
    check(five.length === 2 && five.every((s) => s.cells === 0 && s.head === "nums isn't a list at this step."), 'nums = 5 after a paste: no boxes, "nums isn\'t a list at this step." at every step', five);
    await editMode(page);
    check((await cellValues(page)).join() === '3,1,4', 'after Edit (no run loaded) the stage shows the paste again', await cellValues(page));
    // the same for the String type
    await enter(page, 'string', 'abc');
    await page.fill('#scratch-code', 's = 5\nprint(s)\n');
    await page.click('#ctl-run');
    await settled(page);
    const sFive = await allHeads();
    check(sFive.every((s) => s.cells === 0 && s.head === "s isn't a string at this step."), 's = 5 after a string paste: "s isn\'t a string at this step." at every step', sFive);
    await editMode(page);
    await page.fill('#scratch-code', 'x = 1\n');
    await page.click('#ctl-run');
    await settled(page);
    const sNone = await allHeads();
    check(sNone.every((s) => s.cells === 0 && s.head === "s isn't a string at this step — not defined yet."), 'code without s after a string paste: "not defined yet", no paste', sNone);
    await editMode(page);
    await page.click('#type-list');

    // (d) graph input: int nodes, a-b both ways, a lone node; a DFS over it drives the graph device
    await editMode(page);
    await page.fill('#scratch-code', '');
    const g = await enter(page, 'graph', '1->2, 2->3, 3-4, 5');
    check(g.fix === null && g.code === 'graph = {1: [2], 2: [3], 3: [4], 4: [3], 5: []}\n', 'graph 1->2, 2->3, 3-4, 5 → int-keyed definition', g);
    const pasted = await page.evaluate(() => [...document.querySelectorAll('#scratch-graph [data-node]')].map((n) => n.dataset.node));
    check(pasted.join() === '1,2,3,4,5', 'graph: the pasted map shows nodes 1-5', pasted);
    for (const [inp, re] of [['1->2, 1->2', /listed twice/], ['1-2, 2->1', /listed twice/], ['a->b c', /isn't a node name/]]) {
      const r = await enter(page, 'graph', inp);
      check(re.test(r.fix || ''), `graph ${inp}: fix-it`, r.fix);
    }
    const capG = await enter(page, 'graph', Array.from({ length: 15 }, (_, i) => String(i)).join(', '));
    check(/15 nodes/.test(capG.fix || ''), 'graph: the 14-node cap applies', capG.fix);
    await enter(page, 'graph', '1->2, 2->3, 3-4, 5');
    await page.fill('#scratch-code', (await page.inputValue('#scratch-code'))
      + 'seen = set()\ndef dfs(node):\n    seen.add(node)\n    for nxt in graph[node]:\n        if nxt not in seen:\n            dfs(nxt)\ndfs(1)\nprint(sorted(seen))\n');
    await page.click('#ctl-run');
    const gs = await settled(page);
    check(/^Ran \d+ steps\.$/.test(gs.trim()), 'graph DFS ran', gs);
    await page.evaluate(() => { const s = document.getElementById('scratch-scrub'); s.value = s.max; s.dispatchEvent(new Event('input')); });
    const end = await page.evaluate(() => ({
      nodes: [...document.querySelectorAll('#scratch-graph [data-node]')].map((n) => [n.dataset.node, n.classList.contains('visited'), Number(n.dataset.visits)]),
      live: document.getElementById('scratch-graph').classList.contains('sp-graph-live'),
      out: document.getElementById('scratch-stdout').textContent }));
    check(end.live && end.nodes.map((n) => n[0]).join() === '1,2,3,4,5', 'graph DFS: the live map has nodes 1-5', end);
    check(end.nodes.filter((n) => n[1]).map((n) => n[0]).join() === '1,2,3,4' && end.nodes.find((n) => n[0] === '1')[2] === 1 && end.nodes.find((n) => n[0] === '5')[2] === 0,
      'graph DFS: 1-4 visited (once each counted), 5 never', end.nodes);
    check(end.out === '[1, 2, 3, 4]', 'graph DFS: Output shows [1, 2, 3, 4]', end.out);
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\ninput smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
