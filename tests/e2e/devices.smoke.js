// Scratch Pad devices smoke test: the stage draws the structures the lessons use — Counter / defaultdict /
// OrderedDict cards (with a picker when there are several dicts), deque and tuple sequences, a list of lists as a
// grid, a set as chips — and the existing list / dict devices still work.
// node tests/e2e/devices.smoke.js   (exit code 1 on failure; SHOTS=<dir> saves screenshots)
const path = require('path');
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

async function run(page, type, code) {
  await page.evaluate(() => { const e = document.getElementById('scratch-edit'); if (e && !e.hidden) e.click(); });
  await page.click(`#type-${type}`);
  await page.fill('#scratch-code', code);
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}

const goto = (page, k) => page.evaluate((i) => { const s = document.getElementById('scratch-scrub'); s.value = String(i); s.dispatchEvent(new Event('input')); }, k);
const last = (page) => page.evaluate(() => { const s = document.getElementById('scratch-scrub'); s.value = s.max; s.dispatchEvent(new Event('input')); });
// the first step whose line is `line` and whose `before` has these variable reprs
const findStep = (page, line, before = {}) => page.evaluate(([ln, b]) => window.scratchRun.steps.findIndex((st) => st.line === ln
  && Object.entries(b).every(([n, v]) => (st.before || {})[n] === v)), [line, before]);

// what the stage shows right now
const stage = (page) => page.evaluate(() => {
  const txt = (id) => { const n = document.getElementById(id); return n ? n.textContent : null; };
  const grid = document.getElementById('scratch-grid'), set = document.getElementById('scratch-set');
  return {
    listHead: txt('scratch-list-head'),
    cells: [...document.querySelectorAll('#scratch-cells .sp-cell:not(.gone) .sp-val')].map((c) => c.textContent),
    cellClasses: [...document.querySelectorAll('#scratch-cells .sp-cell')].map((c) => c.className),
    ptrs: [...document.querySelectorAll('#scratch-cells .sp-ptr')].map((p) => p.dataset.ptr),
    cursors: [...document.querySelectorAll('#scratch-cells .sp-cursor')].map((p) => p.dataset.cursor),
    window: (document.getElementById('scratch-cells') || { dataset: {} }).dataset.window || '',
    dictHead: txt('scratch-dict-head'),
    cards: [...document.querySelectorAll('#scratch-cards .sp-card:not(.gone)')].map((c) => [c.dataset.key, c.querySelector('.sp-cv').textContent]),
    cardClasses: [...document.querySelectorAll('#scratch-cards .sp-card')].map((c) => [c.dataset.key, c.className]),
    picker: [...document.querySelectorAll('#scratch-dict-pick [data-dict]')].map((b) => [b.dataset.dict, b.getAttribute('aria-checked')]),
    grid: grid && {
      rows: Number(grid.dataset.rows), cols: Number(grid.dataset.cols),
      values: [...grid.querySelectorAll('.sp-cell:not(.gone)')].map((c) => [Number(c.dataset.row), Number(c.dataset.col), c.textContent]),
      read: [...grid.querySelectorAll('.sp-cell.read')].map((c) => `${c.dataset.row},${c.dataset.col}`),
      write: [...grid.querySelectorAll('.sp-cell.write')].map((c) => `${c.dataset.row},${c.dataset.col}`),
      added: [...new Set([...grid.querySelectorAll('.sp-cell.added')].map((c) => c.dataset.row))],
      gone: grid.querySelectorAll('.sp-cell.gone').length,
      colIdx: [...grid.querySelectorAll(':scope > .sp-idx')].slice(0, 1 + Number(grid.dataset.cols)).map((s) => s.textContent),
    },
    chips: set && [...set.querySelectorAll('.sp-cell')].map((c) => [c.dataset.value, c.className]),
    overcap: (document.querySelector('#scratch-list-head.sp-overcap') || { dataset: {} }).dataset.overcap || null,
  };
});

const SHOTS = process.env.SHOTS;
const shot = async (page, name) => {   // after the step's motion settles
  if (!SHOTS) return;
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
  await page.locator('#scratch-stage').screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

(async () => {
  const { page, logs, close } = await openPage('/scratch.html');
  try {
    // 1. Counter("banana"): cards a / n / b with their counts; the head names the type
    await run(page, 'dict', 'from collections import Counter\ncounts = Counter("banana")\nprint(counts)\n');
    await last(page);
    let s = await stage(page);
    const counts = Object.fromEntries(s.cards);
    check(counts["'a'"] === '3' && counts["'n'"] === '2' && counts["'b'"] === '1' && s.cards.length === 3, 'Counter("banana"): cards a=3, n=2, b=1', s.cards);
    check(/^counts — Counter, 3 keys/.test(s.dictHead || ''), 'Counter: head "counts — Counter, 3 keys"', s.dictHead);
    await shot(page, 'counter');

    // 2. defaultdict(list) grouping: cards hold lists, the head says defaultdict; cards appear / update as it builds
    await run(page, 'dict', "from collections import defaultdict\ngroups = defaultdict(list)\nfor w in ['eat', 'tea', 'tan']:\n    groups[''.join(sorted(w))].append(w)\n");
    await last(page);
    s = await stage(page);
    check(JSON.stringify(s.cards) === JSON.stringify([["'aet'", "['eat', 'tea']"], ["'ant'", "['tan']"]]), 'defaultdict(list): cards aet → [eat, tea], ant → [tan]', s.cards);
    check(/^groups — defaultdict\(list\), 2 keys/.test(s.dictHead || ''), 'defaultdict: head names defaultdict(list)', s.dictHead);
    const k2 = await findStep(page, 4, {});
    let sawAdded = false, sawUpdated = false;
    for (let k = k2; k < k2 + 8; k++) {
      await goto(page, k); const c = (await stage(page)).cardClasses;
      sawAdded = sawAdded || c.some(([, cl]) => / added/.test(cl)); sawUpdated = sawUpdated || c.some(([, cl]) => / updated/.test(cl));
    }
    check(sawAdded && sawUpdated, 'defaultdict: a new key pops in, an appended-to key updates', { sawAdded, sawUpdated });
    await shot(page, 'defaultdict');
    // a lambda factory, defaultdict(None, …) and both OrderedDict repr forms
    await run(page, 'dict', "from collections import defaultdict\ndd = defaultdict(lambda: 0)\ndd['x'] += 1\n");
    await last(page);
    s = await stage(page);
    check(/^dd — defaultdict\(lambda\), 1 key/.test(s.dictHead || '') && JSON.stringify(s.cards) === JSON.stringify([["'x'", '1']]), 'defaultdict(lambda: 0): head + card', s);
    await run(page, 'dict', "from collections import defaultdict, OrderedDict\nn = defaultdict(None, {'a': 1})\no = OrderedDict()\no['k'] = 2\nclass Old(dict):\n    def __repr__(self):\n        return \"OrderedDict([('a', 1), ('b', [2, 3])])\"\nold = Old()\n");
    await last(page);
    s = await stage(page);
    check(/^n — defaultdict\(None\), 1 key/.test(s.dictHead || '') && JSON.stringify(s.picker.map(([n]) => n)) === JSON.stringify(['n', 'o', 'old']), 'defaultdict(None, …): drawn; picker lists n, o, old', s);
    await page.click('#scratch-dict-pick [data-dict="o"]');
    s = await stage(page);
    check(/^o — OrderedDict, 1 key/.test(s.dictHead || '') && JSON.stringify(s.cards) === JSON.stringify([["'k'", '2']]), 'OrderedDict({...}): head + card', s);
    await page.click('#scratch-dict-pick [data-dict="old"]');
    s = await stage(page);
    check(/^old — OrderedDict, 2 keys/.test(s.dictHead || '') && JSON.stringify(s.cards) === JSON.stringify([["'a'", '1'], ["'b'", '[2, 3]']]), "the older OrderedDict([('a', 1)]) form: cards", s);

    // 3. the dict picker: two dicts → buttons; the first is drawn; clicking the other draws it, and it stays while stepping
    await run(page, 'dict', "from collections import Counter\nprices = {'apple': 3}\nletters = Counter('hi')\nprices['pear'] = 5\n");
    await last(page);
    s = await stage(page);
    check(JSON.stringify(s.picker) === JSON.stringify([['prices', 'true'], ['letters', 'false']]) && /^prices — 2 keys/.test(s.dictHead || ''), 'picker: prices (default, plain dict head) and letters', s);
    await page.click('#scratch-dict-pick [data-dict="letters"]');
    s = await stage(page);
    check(/^letters — Counter, 2 keys/.test(s.dictHead || '') && JSON.stringify(s.cards) === JSON.stringify([["'h'", '1'], ["'i'", '1']]) && s.picker[1][1] === 'true', 'picker: clicking letters draws the Counter', s);
    await shot(page, 'dict-picker');
    await page.click('#ctl-back');
    s = await stage(page);
    check(/^letters — Counter/.test(s.dictHead || ''), 'picker: the choice stays while stepping', s.dictHead);

    // 4. BFS with a deque: q is the stage's sequence, shrinking on popleft and growing on append
    await run(page, 'list', 'from collections import deque\ngraph = {0: [1, 2], 1: [3], 2: [3], 3: []}\nseen = {0}\nq = deque([0])\norder = []\nwhile q:\n    node = q.popleft()\n    order.append(node)\n    for nxt in graph[node]:\n        if nxt not in seen:\n            seen.add(nxt)\n            q.append(nxt)\n');
    const n4 = Number(await page.getAttribute('#scratch-scrub', 'max')) + 1, lens = [], heads = [];
    let sawRemoved = false, sawAddedQ = false, shotQ = false;
    for (let k = 0; k < n4; k++) {
      await goto(page, k); s = await stage(page);
      if (s.listHead && s.listHead.startsWith('q — ')) { heads.push(s.listHead); lens.push(s.cells.length); }
      sawRemoved = sawRemoved || s.cellClasses.some((c) => /\bgone\b/.test(c)); sawAddedQ = sawAddedQ || s.cellClasses.some((c) => /\badded\b/.test(c));
      if (!shotQ && s.cells.length >= 2 && s.cellClasses.some((c) => /\badded\b/.test(c))) { shotQ = true; await shot(page, 'deque'); }
    }
    check(heads.length > 0 && heads.every((h) => /^q — deque, \d+ values?/.test(h)), 'deque: the stage head is "q — deque, N values"', heads.slice(0, 3));
    check(lens.some((x, i) => i && x < lens[i - 1]) && lens.some((x, i) => i && x > lens[i - 1]), 'deque: q shrinks (popleft) and grows (append)', lens);
    check(sawRemoved && sawAddedQ, 'deque: popleft fades a box out, append pops one in', { sawRemoved, sawAddedQ });
    await run(page, 'list', 'from collections import deque\nq = deque([1, 2], maxlen=2)\nq.append(3)\n');
    await last(page);
    s = await stage(page);
    check(/^q — deque \(maxlen 2\), 2 values/.test(s.listHead || '') && JSON.stringify(s.cells) === JSON.stringify(['2', '3']), 'deque(maxlen=2): head + values', s);

    // 5. tuples
    for (const [code, head, cells] of [['t = (1, 2, 3)\nprint(t)\n', /^t — tuple, 3 values/, ['1', '2', '3']], ['t = (7,)\n', /^t — tuple, 1 value\b/, ['7']], ['t = ()\n', /^t — tuple, 0 values/, []]]) {
      await run(page, 'list', code);
      await last(page);
      s = await stage(page);
      check(head.test(s.listHead || '') && JSON.stringify(s.cells) === JSON.stringify(cells), `tuple ${code.split('\n')[0]}: drawn`, s);
    }
    await run(page, 'list', 't = (1, 2, 3)\nprint(t)\n');
    await shot(page, 'tuple');

    // 6. a grid (problem 179 style): 2 × 3, a read highlight on the cell the line reads, a write, an appended row
    await run(page, 'list', 'grid = [[0, 1, 0], [1, 1, 0]]\nperim = 0\nfor r in range(len(grid)):\n    for c in range(len(grid[0])):\n        if grid[r][c] == 1:\n            perim += 4\ngrid[0][0] = 9\ngrid.append([1, 1, 1])\n');
    await goto(page, 0);
    s = await stage(page);
    check(s.grid && s.grid.rows === 2 && s.grid.cols === 3 && JSON.stringify(s.grid.colIdx) === JSON.stringify(['', '0', '1', '2']) && s.grid.values.length === 6
      && /^grid — list of lists, 2 rows × 3 columns/.test(s.listHead || '') && s.cells.length === 0, 'grid: 2 × 3 cells with column indices, no list boxes', s);
    const kr = await findStep(page, 5, { r: '1', c: '0' });
    await goto(page, kr);
    s = await stage(page);
    check(kr > 0 && JSON.stringify(s.grid.read) === JSON.stringify(['1,0']), 'grid: grid[r][c] with r=1, c=0 highlights cell (1,0) only', { kr, read: s.grid && s.grid.read });
    await shot(page, 'grid-read');
    const kr2 = await findStep(page, 5, { r: '0', c: '2' });
    await goto(page, kr2);
    s = await stage(page);
    check(JSON.stringify(s.grid.read) === JSON.stringify(['0,2']), 'grid: r=0, c=2 highlights cell (0,2)', s.grid.read);
    const kw = await findStep(page, 7);
    await goto(page, kw);
    s = await stage(page);
    check(JSON.stringify(s.grid.write) === JSON.stringify(['0,0']) && s.grid.values[0][2] === '9' && s.grid.read.length === 0, 'grid: grid[0][0] = 9 highlights cell (0,0)', s.grid);
    await shot(page, 'grid-write');
    await goto(page, kw + 1);
    s = await stage(page);
    check(s.grid.rows === 3 && JSON.stringify(s.grid.added) === JSON.stringify(['2']), 'grid: an appended row pops in', s.grid);
    await run(page, 'list', 'grid = [[1, 2], [3], [4, 5]]\ngrid.pop(1)\n');
    await last(page);
    s = await stage(page);
    check(s.grid && s.grid.rows === 2 && s.grid.cols === 2 && s.grid.gone === 1, 'grid: ragged rows drawn; a popped row fades out', s.grid);
    await run(page, 'list', 'grid = [[0] for _ in range(26)]\n');
    await last(page);
    s = await stage(page);
    check(!s.grid && s.overcap === '26', 'grid over 25 rows: the over-cap message', s);
    await run(page, 'list', 'grid = [list(range(26))]\n');
    await last(page);
    s = await stage(page);
    check(!s.grid && s.overcap === '26' && /26 columns/.test(s.listHead), 'grid over 25 columns: the over-cap message', s);

    // 7. a set as chips: added and removed by value
    await run(page, 'list', 'seen = {1}\nseen.add(2)\nseen.discard(1)\n');
    await goto(page, 1);
    s = await stage(page);
    check(/^seen — set, 2 values/.test(s.listHead || '') && JSON.stringify(s.chips) === JSON.stringify([['1', 'sp-cell'], ['2', 'sp-cell added']]), 'set: chips 1, 2 with 2 added', s);
    await shot(page, 'set');
    await goto(page, 2);
    s = await stage(page);
    check(JSON.stringify(s.chips) === JSON.stringify([['2', 'sp-cell'], ['1', 'sp-cell gone']]), 'set: discard(1) fades its chip out', s.chips);

    // 8. no regressions: a 1-D list (pointers, band), a for-loop cursor, a plain dict's added / updated / removed cards
    await run(page, 'list', 'nums = [3, 1, 4, 1]\nl, r = 0, len(nums) - 1\nwhile l < r:\n    nums[l], nums[r] = nums[r], nums[l]\n    l += 1\n    r -= 1\n');
    await goto(page, 1);
    s = await stage(page);
    check(!s.grid && /^nums — 4 values/.test(s.listHead || '') && JSON.stringify(s.ptrs.sort()) === JSON.stringify(['l', 'r']) && s.window === '0,3', 'list: pointers l, r and the window band', s);
    await run(page, 'list', 'nums = [5, 6, 7]\ntotal = 0\nfor x in nums:\n    total += x\n');
    await goto(page, 3);
    s = await stage(page);
    check(JSON.stringify(s.cursors) === JSON.stringify(['x']), 'list: the for-loop cursor', s.cursors);
    await run(page, 'dict', "d = {}\nd['a'] = 1\nd['a'] = 2\ndel d['a']\nd['b'] = 0\n");
    const cls = [];
    for (let k = 1; k <= 3; k++) { await goto(page, k); cls.push((await stage(page)).cardClasses); }
    check(/ added/.test(cls[0][0][1]) && / updated/.test(cls[1][0][1]) && / gone/.test(cls[2][0][1]), 'plain dict: added, updated, removed cards', cls);
    await last(page);
    s = await stage(page);
    check(/^d — 1 key/.test(s.dictHead || '') && s.picker.length === 0, 'plain dict: head without a type, no picker for one dict', s);
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\ndevices smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
