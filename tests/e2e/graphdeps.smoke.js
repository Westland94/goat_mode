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

// a Day 7-shaped input of about the real size: NEED nodes SHOVEL can reach (plus SHOVEL), the rest unrelated; lines shuffled
function bigInput() {
  let seed = 12345; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const nm = (i, tag) => { let s = ''; let k = i + 1; while (k > 0) { s = String.fromCharCode(65 + (k - 1) % 26) + s; k = Math.floor((k - 1) / 26); } return tag + s; };
  const sign = (v) => (v < 0 ? String(v) : '+' + v);
  const rules = {}, lines = [];
  const make = (names) => names.forEach((n, i) => {
    if (i < 12 || rnd(5) === 0) rules[n] = ['at', 1000 + rnd(9000), 1000 + rnd(9000)];
    else if (rnd(2)) rules[n] = ['from', names[i - 1 - rnd(Math.min(i, 12))], rnd(401) - 200, rnd(401) - 200];
    else rules[n] = ['between', names[i - 1 - rnd(Math.min(i, 12))], names[i - 1 - rnd(Math.min(i, 12))]];
  });
  const need = Array.from({ length: 160 }, (_, i) => nm(i, 'KQ')), other = Array.from({ length: 630 }, (_, i) => nm(i, 'XZ'));
  make(need); make(other);
  rules.SHOVEL = ['between', need[need.length - 1], need[need.length - 2]];
  for (const [n, r] of Object.entries(rules)) lines.push(r[0] === 'at' ? `${n} is at ${r[1]},${r[2]}` : r[0] === 'from' ? `${n} is ${sign(r[2])},${sign(r[3])} from ${r[1]}` : `${n} is between ${r[1]} and ${r[2]}`);
  for (let i = lines.length - 1; i > 0; i--) { const j = rnd(i + 1); [lines[i], lines[j]] = [lines[j], lines[i]]; }
  const memo = {}, where = (n) => { if (n in memo) return memo[n]; const r = rules[n]; let p;
    if (r[0] === 'at') p = [r[1], r[2]]; else if (r[0] === 'from') { const b = where(r[1]); p = [b[0] + r[2], b[1] + r[3]]; }
    else { const a = where(r[1]), b = where(r[2]); p = [Math.floor((a[0] + b[0]) / 2), Math.floor((a[1] + b[1]) / 2)]; }
    return (memo[n] = p); };
  const p = where('SHOVEL');
  return { text: lines.join('\n'), lines: lines.length, needed: Object.keys(memo).length, answer: `(${p[0]}, ${p[1]})` };
}

// a learner's solver: rules in `unknown`, answers in `known`, a recursive solve_parents (returns None, writes known)
const KNOWN_UNKNOWN = "d = text.split('\\n')\nknown = {}\nshove = []\nunknown = {}\n\nfor path in d:\n  path = path.split(' ')\n  node = path[0]\n  if path[2] == 'at':\n    coords = path[3].split(',')\n    x = int(coords[0])\n    y = int(coords[1])\n    known[node] = [x,y]\n  elif path[2] == 'between':\n    if path[3] in known and path[5] in known:\n      #find mid point\n      x_prime = int((known[path[3]][0] + known[path[5]][0])/2)\n      y_prime = int((known[path[3]][1] + known[path[5]][1])/2)\n      known[node] = [x_prime,y_prime]\n    else:\n      unknown[node] = [path[3],path[5],None,None]\n  elif path[3] == 'from':\n      coords = path[2].replace('+','').split(',')\n      x_prime = int(coords[0])\n      y_prime = int(coords[1])\n      if path[4] in known:\n        known[node] = [known[path[4]][0] + x_prime,known[path[4]][1] + y_prime]\n      else:\n        unknown[node] = [path[4],None,x_prime,y_prime]\n\ndef solve_parents(parent_data,current):\n  p1,p2,xp,yp = parent_data\n\n  if p1 in known:\n    if p2 in known:\n      known[current] = [int((known[p1][0] + known[p2][0])/2),int((known[p1][1] + known[p2][1])/2)]\n    elif p2 == None:\n      known[current] = [known[p1][0] + xp,known[p1][1] + yp]\n    else:\n      solve_parents(unknown[p2],p2)\n\n  elif p1 not in known:\n    if p2 in known:\n      solve_parents(unknown[p1],p1)\n\n    elif p2 == None:\n      solve_parents(unknown[p1],p1)\n    else:\n      solve_parents(unknown[p1],p1)\n      solve_parents(unknown[p2],p2)\n\n  return \n\n \n\nres = solve_parents(unknown['SHOVEL'],'SHOVEL')\n";
// a 25-line generated test input (solvable; GKA is between YI, solved while parsing, and JG)
const TEST25 = "LWYHS is between YI and XIX\nXL is at 14855,12044\nLD is at 10570,6989\nDYM is between QC and XIX\nJG is between QSC and TLIEF\nXNFFH is at 1841,2817\nGMGSX is -300,+0 from BMPEA\nQC is between YI and GKA\nAM is between GKA and CMGUY\nXIX is between KZBG and BMPEA\nVJF is between JG and LWYHS\nXM is at 3775,12525\nBMPEA is -186,+0 from KZBG\nSHOVEL is between CMGUY and XIX\nKZBG is between QOTC and QSC\nQSC is between XNFFH and XM\nHOI is +14,+0 from GMGSX\nCMGUY is -152,+0 from GKA\nTLIEF is at 12086,1105\nGKA is between YI and JG\nIR is between CMGUY and QC\nYI is between QSC and TLIEF\nWM is between QC and XIX\nBZ is -177,+0 from LWYHS\nQOTC is at 6472,10081";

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

    // ---- a solver that keeps rules in `unknown` and answers in `known` (a learner's own shape, bug included):
    // parents solved while parsing live only in `known` and must still be drawn; `known` drives "resolved"
    await page.click('#type-text');
    await page.fill('#scratch-code', '');
    await page.fill('#scratch-text', TEXT);
    await page.click('#scratch-parse');
    code = await page.inputValue('#scratch-code');
    await page.fill('#scratch-code', code.trimEnd() + '\n' + KNOWN_UNKNOWN);
    let st = await runCode(page);
    const kuOpts = await page.evaluate(() => [...document.querySelectorAll('#scratch-graph-pick option')].map((o) => o.value));
    check(kuOpts.includes('unknown') && !kuOpts.includes('known'), 'the picker offers unknown (its rules mention names kept in known), not known', kuOpts);
    await page.selectOption('#scratch-graph-pick', 'unknown');
    g = await graph(page);
    const edgeSet = g ? g.edges.map((e) => e.replace(/'/g, '')) : [];
    check(['SHOVEL>F', 'SHOVEL>C', 'C>D'].every((e) => edgeSet.includes(e)), 'SHOVEL shows BOTH parents (F lives only in known) and C → D', edgeSet);
    check(g && Object.keys(g.nodes).sort().join() === 'C,D,F,SHOVEL' && g.unused === 'Not needed for SHOVEL: G', 'only what SHOVEL needs is drawn; G is not needed', g && [Object.keys(g.nodes), g.unused]);
    await goto(page, 0); g = await graph(page);
    check(has(g.nodes.F, 'base') && g.nodes.F.value === '[9960, 13817]' && has(g.nodes.D, 'base') && g.nodes.D.value === '[10501, 13717]', 'F and D, solved while parsing, are green with their known values from step 1', [g.nodes.F, g.nodes.D]);
    k = await frameWhere(page, (f) => f.cur === "'C'");
    await goto(page, k); g = await graph(page);
    check(has(g.nodes.SHOVEL, 'waiting') && has(g.nodes.C, 'waiting') && has(g.nodes.C, 'current'), 'while solve_parents runs for C, SHOVEL and C wait (gray) and C is current', g && [g.nodes.SHOVEL.cls, g.nodes.C.cls]);
    await last(page); g = await graph(page);
    check(has(g.nodes.C, 'resolved') && g.nodes.C.value === '[10410, 13777]' && !g.nodes.C.hit && /· 0 cache hits/.test(g.head), 'C is resolved from known (its first call is not a cache hit)', g && [g.nodes.C, g.head]);
    check(has(g.nodes.SHOVEL, 'returned') && g.nodes.SHOVEL.value === 'no value' && !has(g.nodes.SHOVEL, 'resolved'), 'SHOVEL returned without a value: dashed, "no value"', g && g.nodes.SHOVEL);
    await shot(page, 'known-unknown');
    // the 25-line test input: at GKA's call, both of its parents (YI, solved at parse, and JG) are drawn
    await page.fill('#scratch-code', '');
    await page.fill('#scratch-text', TEST25);
    await page.click('#scratch-parse');
    code = await page.inputValue('#scratch-code');
    await page.fill('#scratch-code', code.trimEnd() + '\n' + KNOWN_UNKNOWN);
    await runCode(page);
    await page.selectOption('#scratch-graph-pick', 'unknown');
    k = await frameWhere(page, (f) => f.cur === "'GKA'");
    await goto(page, k); g = await graph(page);
    const gka = g ? g.edges.filter((e) => e.startsWith("'GKA'>")).map((e) => e.split('>')[1].replace(/'/g, '')).sort() : [];
    check(k >= 0 && gka.join() === 'JG,YI', 'at the GKA call, both parents YI and JG are drawn', [k, gka]);

    // ---- a full-size input file (~790 lines, synthetic): Load file…, setup skipped, the whole graph with zoom and pan
    const BIG = bigInput();
    await page.click('#type-text');
    check(await page.isVisible('#scratch-load') && !(await page.isVisible('#scratch-input')), 'Text type has a Load file… button');
    check(await page.isVisible('#ctl-record-setup'), 'Text type shows "Record setup too"');
    await page.fill('#scratch-code', '');
    await page.setInputFiles('#scratch-file', { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.from(BIG.text) });
    await page.waitForFunction(() => /^Loaded big\.txt/.test(document.getElementById('scratch-status').textContent));
    code = await page.inputValue('#scratch-code');
    check(code.startsWith('text = """') && code.length > 20000 && (await page.textContent('#scratch-status')).includes(`${BIG.lines.toLocaleString()} lines`), 'the file loads into text = """…""" (over 20,000 characters)', (await page.textContent('#scratch-status')));
    await page.fill('#scratch-code', code.trimEnd() + '\n' + PARSE + WHERE(true) + '\nprint(where("SHOVEL"))\n');
    st = await runCode(page);
    if (await page.$('#scratch-more-steps')) { await page.click('#scratch-more-steps'); st = await page.waitForFunction(() => !document.getElementById('ctl-run').disabled && /^(Ran|Stopped|The|\w+Error)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 }).then(() => page.textContent('#scratch-status')); }
    check(/^Ran \d+ steps\. Lines 1–\d+ ran unrecorded \(setup\)/.test(st), 'the run finishes and says which setup lines ran unrecorded', st);
    const firstLine = await page.evaluate(() => window.scratchRun.steps[0].line);
    check(firstLine > BIG.lines && st.includes(`Lines 1–${firstLine - 1} ran`), 'the first recorded step is inside where(), past the parsing', [firstLine, st]);
    const bigOut = await page.evaluate(() => window.scratchRun.stdout.trim());
    check(bigOut === BIG.answer, 'it prints the right SHOVEL', [bigOut, BIG.answer]);
    check(await page.evaluate(() => !!document.querySelector('#scratch-vars-body [data-var="text"][data-clipped]')), 'the Variables panel clips the long text value');
    await page.selectOption('#scratch-graph-pick', 'defs');
    g = await graph(page);
    check(g && Object.keys(g.nodes).length === BIG.needed && BIG.needed > 20, `all ${BIG.needed} needed nodes are drawn`, g && Object.keys(g.nodes).length);
    check(await page.isVisible('#scratch-depview') && await page.isVisible('#scratch-dep-tools'), 'a big graph gets the zoom / pan viewport');
    const vb = () => page.evaluate(() => document.getElementById('scratch-depgraph').getAttribute('viewBox').split(' ').map(Number));
    const curInView = () => page.evaluate(() => {
      const svg = document.getElementById('scratch-depgraph'), [x, y, w, h] = svg.getAttribute('viewBox').split(' ').map(Number);
      const c = svg.querySelector('.sp-node.current circle'); if (!c) return null;
      const cx = Number(c.getAttribute('cx')), cy = Number(c.getAttribute('cy')); return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
    });
    const deep = await frameWhere(page, (f) => f.chain.length >= 4);
    await goto(page, deep);
    check(await curInView(), 'Follow keeps the node being resolved in view');
    await goto(page, deep + 40);
    check(await curInView() !== false, 'Follow re-centres 40 steps later');
    const w0 = (await vb())[2];
    await page.click('#scratch-dep-zin');
    check((await vb())[2] < w0, '+ zooms in', [(await vb())[2], w0]);
    await page.click('#scratch-dep-fit');
    const fitW = (await vb())[2];
    check(fitW > w0 && (await page.getAttribute('#scratch-dep-follow', 'aria-pressed')) === 'false', 'Fit shows the whole graph and turns Follow off', fitW);
    await page.click('#scratch-dep-follow');
    await page.click('#scratch-dep-zin'); await page.click('#scratch-dep-zin');
    const box = await page.$eval('#scratch-depgraph', (n) => { const b = n.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    const before = await vb();
    await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x - 80, box.y - 40, { steps: 5 }); await page.mouse.up();
    const after = await vb();
    check(after[0] > before[0] && (await page.getAttribute('#scratch-dep-follow', 'aria-pressed')) === 'false', 'dragging pans and turns Follow off', [before, after]);
    await goto(page, deep + 41);
    check((await vb())[0] === after[0], 'with Follow off, stepping keeps your view', [after, await vb()]);
    await last(page); g = await graph(page);
    check(g && has(g.nodes.SHOVEL, 'resolved') && g.head.includes(`${BIG.needed} resolved`), 'at the end SHOVEL is resolved and the header counts every needed node', g && g.head);
    await shot(page, 'big');
    await page.check('#ctl-record-setup');
    st = await runCode(page);
    check(/step limit/.test(st) && !/unrecorded/.test(st) && (await page.evaluate(() => window.scratchRun.steps[0].line)) === 1, '"Record setup too" steps through the parsing again', st);
    await page.uncheck('#ctl-record-setup');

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
