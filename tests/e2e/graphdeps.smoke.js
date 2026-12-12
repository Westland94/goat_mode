// Scratch Pad dependency-graph smoke test (AoC-style "X is defined from Y and Z"): the Text input takes a multi-line
// puzzle input; after a Run, "Draw as a graph" lists the dicts whose values mention their own keys; the picked dict is
// drawn in layers and follows the recursion — waiting calls gray, base cases green, resolved values, cache hits.
// node tests/e2e/graphdeps.smoke.js   (exit code 1 on failure; SHOTS=<dir> saves screenshots)
const path = require('path');
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const TEXT = `A is at 10606,13707
B is +17,-161 from A
C is -91,+60 from D
E is at 10379,13888
G is +0,-0 from H
SHOVEL is between F and C
F is at 9960,13817
D is between E and B`;

const PARSE = `
defs = {}
for line in text.splitlines():
    name, rest = line.split(" is ")
    if rest.startswith("at "):
        x, y = rest[3:].split(",")
        defs[name] = ("at", int(x), int(y))
    elif rest.startswith("between "):
        a, b = rest[8:].split(" and ")
        defs[name] = ("between", a, b)
    else:
        off, base = rest.split(" from ")
        dx, dy = off.split(",")
        defs[name] = ("from", base, int(dx), int(dy))
`;

const WHERE = (memo) => `
memo = {}
def where(name):
${memo ? '    if name in memo:\n        return memo[name]\n' : ''}    rule = defs[name]
    if rule[0] == "at":
        pos = (rule[1], rule[2])
    elif rule[0] == "from":
        bx, by = where(rule[1])
        pos = (bx + rule[2], by + rule[3])
    else:
        ax, ay = where(rule[1])
        bx, by = where(rule[2])
        pos = ((ax + bx) // 2, (ay + by) // 2)
    memo[name] = pos
    return pos
`;

async function runCode(page) {
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}
const goto = (page, k) => page.evaluate((i) => { const s = document.getElementById('scratch-scrub'); s.value = String(i); s.dispatchEvent(new Event('input')); }, k);
const last = (page) => page.evaluate(() => { const s = document.getElementById('scratch-scrub'); s.value = s.max; s.dispatchEvent(new Event('input')); });
const frameWhere = (page, fn) => page.evaluate((src) => window.scratchRun.dep.frames.findIndex(new Function('f', `return (${src})(f)`)), fn.toString());

const graph = (page) => page.evaluate(() => {
  const svg = document.getElementById('scratch-depgraph');
  if (!svg) return null;
  const nodes = {};
  for (const g of svg.querySelectorAll('.sp-node')) {
    const c = g.querySelector('circle');
    nodes[g.dataset.node] = { cls: g.className.baseVal, y: Number(c.getAttribute('cy')), x: Number(c.getAttribute('cx')),
      value: (g.querySelector('.sp-val') || {}).textContent || null, hit: (g.querySelector('.sp-hit') || {}).textContent || null,
      again: (g.querySelector('[data-again]') || {}).textContent || null };
  }
  const edges = [...svg.querySelectorAll('.sp-edge')].map((e) => e.dataset.edge);
  return { nodes, edges, layout: svg.dataset.layout, head: (document.getElementById('scratch-dep-head') || {}).textContent || '',
    unused: (document.getElementById('scratch-dep-unused') || {}).textContent || null };
});
const has = (n, c) => !!n && n.cls.split(' ').includes(c);

const SHOTS = process.env.SHOTS;
const shot = async (page, name) => { if (!SHOTS) return; await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, `graphdeps-${name}.png`), fullPage: false }); };

(async () => {
  const { page, logs, close } = await openPage('/scratch.html');
  try {
    // ---- Text input
    await page.click('#type-text');
    check(await page.isVisible('#scratch-text') && !(await page.isVisible('#scratch-input')), 'Text type shows the multi-line box instead of the one-line input');
    await page.fill('#scratch-text', TEXT);
    await page.click('#scratch-parse');
    let code = await page.inputValue('#scratch-code');
    check(code.startsWith('text = """A is at 10606,13707\nB is +17,-161 from A') && code.trimEnd().endsWith('D is between E and B"""'), 'the pasted text becomes text = """…""" in the editor', code.slice(0, 80));
    check(/text — 8 lines/.test(await page.textContent('#scratch-render')), 'the stage previews the text (8 lines)');

    // user code after the block survives a re-paste; the whole old block is replaced
    await page.fill('#scratch-code', code.trimEnd() + '\n' + PARSE + 'print(len(defs))\n');
    await page.fill('#scratch-text', 'X is at 1,2\nY is +1,+1 from X');
    await page.click('#scratch-parse');
    code = await page.inputValue('#scratch-code');
    check(code.startsWith('text = """X is at 1,2\nY is +1,+1 from X"""\n') && !code.includes('SHOVEL') && code.includes('print(len(defs))') && (code.match(/text = /g) || []).length === 1,
      'a re-paste replaces the whole multi-line text block and keeps the code after it', code.slice(0, 120));
    await page.fill('#scratch-text', '"""quoted""" and \\ back\\slash"');
    await page.click('#scratch-parse');
    code = await page.inputValue('#scratch-code');
    await page.fill('#scratch-code', code.split('\n')[0] + '\nprint(text)\n');
    await runCode(page);
    check((await page.evaluate(() => window.scratchRun.stdout)).trim() === '"""quoted""" and \\ back\\slash"', 'quotes and backslashes in pasted text come through exactly',
      await page.evaluate(() => window.scratchRun.stdout));
    check(await page.isHidden('#scratch-graph-pickrow'), 'with no candidate dict, the picker stays hidden');

    // ---- Day 7: parse + memoized recursion
    await page.fill('#scratch-text', TEXT);
    await page.click('#scratch-parse');
    code = await page.inputValue('#scratch-code');
    await page.fill('#scratch-code', code.trimEnd() + '\n' + PARSE + WHERE(true) + '\nprint(where("SHOVEL"))\n');
    const status = await runCode(page);
    check(/^Ran \d+ steps/.test(status), 'the Day 7 program runs', status);
    const out = await page.evaluate(() => window.scratchRun.stdout);
    check(out.trim().split('\n').pop() === '(10185, 13797)', 'it prints the SHOVEL', out);
    const opts = await page.evaluate(() => [...document.querySelectorAll('#scratch-graph-pick option')].map((o) => o.value));
    check(await page.isHidden('#scratch-graph-pickrow') === false && JSON.stringify(opts) === JSON.stringify(['', 'defs']), 'the picker lists defs only (not memo, not text)', opts);
    check((await graph(page)) === null, 'nothing is drawn as a graph before a pick');

    await page.selectOption('#scratch-graph-pick', 'defs');
    let g = await graph(page);
    check(!!g && g.layout === 'layered', 'picking defs draws it in layers', g && g.layout);
    const ys = g ? Object.fromEntries(Object.entries(g.nodes).map(([n, v]) => [n, v.y])) : {};
    check(g && Object.keys(g.nodes).sort().join() === 'A,B,C,D,E,F,SHOVEL', 'only the 7 nodes SHOVEL needs are drawn', g && Object.keys(g.nodes));
    check(g && ys.SHOVEL < Math.min(...Object.entries(ys).filter(([n]) => n !== 'SHOVEL').map(([, y]) => y)) && ys.A === Math.max(...Object.values(ys)), 'SHOVEL is the top layer, A the bottom one', ys);
    check(g && g.edges.every((e) => { const [a, b] = e.split('>').map((x) => x.replace(/'/g, '')); return ys[a] < ys[b]; }), 'every dependency arrow points down a layer', g && g.edges);
    check(g && g.unused === 'Not needed for SHOVEL: G', 'G is listed as not needed', g && g.unused);
    check((await page.$('#scratch-cards [data-key="\'defs\'"]')) === null && (await page.textContent('#scratch-render')).includes('memo'), 'memo still shows as dict cards; defs does not');

    let k = await frameWhere(page, (f) => f.cur === "'D'");
    await goto(page, k); g = await graph(page);
    check(['SHOVEL', 'C', 'D'].every((n) => has(g.nodes[n], 'waiting')) && has(g.nodes.D, 'current') && !has(g.nodes.A, 'waiting'),
      'while where("D") runs, SHOVEL, C and D are gray (waiting) and D is current', g && Object.fromEntries(Object.entries(g.nodes).map(([n, v]) => [n, v.cls])));
    check(/resolving D \(waiting: SHOVEL → C → D\)/.test(g.head), 'the header names the waiting chain', g.head);
    await shot(page, 'waiting');

    k = await frameWhere(page, (f) => "'A'" in f.resolved);
    await goto(page, k); g = await graph(page);
    check(has(g.nodes.A, 'base') && g.nodes.A.value === '(10606, 13707)' && has(g.nodes.B, 'waiting'), 'when where("A") returns, A turns green (base) with its value; B still waits', g.nodes.A);

    await last(page); g = await graph(page);
    check(Object.values(g.nodes).every((n) => has(n, 'base') || has(n, 'resolved')), 'at the end every needed node is resolved');
    check(has(g.nodes.SHOVEL, 'resolved') && g.nodes.SHOVEL.value === '(10185, 13797)', 'SHOVEL shows (10185, 13797)', g.nodes.SHOVEL);
    check(['A', 'E', 'F'].every((n) => has(g.nodes[n], 'base')) && ['B', 'C', 'D'].every((n) => has(g.nodes[n], 'resolved')), 'base cases are green, the rest resolved');
    await shot(page, 'done');

    // the pick is kept for the next Run
    await runCode(page);
    check((await page.inputValue('#scratch-graph-pick')) === 'defs' && (await graph(page)) !== null, 'the pick survives a second Run');

    // ---- cache hits vs. recomputing: two nodes share a dependency that has its own dependency
    const SHARED = `defs = {"R": ("between", "P", "Q"), "P": ("from", "B", 1, 1), "Q": ("from", "B", 2, 2), "B": ("from", "A", 5, 5), "A": ("at", 0, 0)}\n`;
    await page.fill('#scratch-code', SHARED + WHERE(true) + '\nprint(where("R"))\n');
    await runCode(page); await last(page); g = await graph(page);
    check(g && g.nodes.B.hit === '×1 reused' && /1 cache hit\b/.test(g.head), 'with a memo, the shared B is reused once', g && [g.nodes.B, g.head]);
    await page.fill('#scratch-code', SHARED + WHERE(false) + '\nprint(where("R"))\n');
    await runCode(page); await last(page); g = await graph(page);
    check(g && g.nodes.B.again === '×1 again' && !g.nodes.B.hit, 'without a memo, B is computed again', g && g.nodes.B);

    // ---- unpicking puts the stage back; no page errors
    await page.selectOption('#scratch-graph-pick', '');
    check((await graph(page)) === null, 'unpicking removes the graph');
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(!errs.length, 'no page errors', errs);
  } catch (e) {
    console.log('FAIL exception', e);
    failures.push('exception');
  } finally {
    await close();
  }
  console.log(failures.length ? `\n${failures.length} failed` : '\nall ok');
  process.exit(failures.length ? 1 : 0);
})();
