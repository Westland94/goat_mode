// Scratch Pad traversal smoke test: Graph mode over BFS (deque), recursive DFS, stack DFS (with a rejected-pop
// `continue`) and BFS over (node, dist) tuples, on one small graph. Checks the graph frames built from the trace + the
// worker's static walk roles: walked edges only on calls, skipped (rejected) edges, visit counts, rejected pops, and
// the stage events (node_visit / edge_skip) agreeing with the frames; the frontier (waiting nodes, node states), the
// discovery (tree) edges and the frontier strip under the map; which way each check (if / elif / while) went — the
// decisions read from the steps and the worker's static branches, the editor's verdict tag, the Decision note and the
// check-yes / check-no edge of a neighbour check — in Graph mode and, for the editor, in List mode.
// node tests/e2e/traversal.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');
const SHOTS = process.env.SHOTS;   // a folder: saves the BFS D-False check as bfs-d-false.png

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const GRAPH = "graph = {'A': ['B', 'C'], 'B': ['D'], 'C': ['D', 'E'], 'D': ['F'], 'E': ['F'], 'F': []}";
const PROGS = {
  BFS: `from collections import deque
${GRAPH}
seen = {'A'}
q = deque(['A'])
order = []
while q:
    node = q.popleft()
    order.append(node)
    for nxt in graph[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append(nxt)
print(order)`,
  DFS_REC: `${GRAPH}
seen = set()
def dfs(node):
    seen.add(node)
    for nxt in graph[node]:
        if nxt not in seen:
            dfs(nxt)
dfs('A')
print(seen)`,
  DFS_STACK: `${GRAPH}
seen = set()
stack = ['A']
while stack:
    node = stack.pop()
    if node in seen:
        continue
    seen.add(node)
    for nxt in graph[node]:
        stack.append(nxt)`,
  BFS_TUPLE: `from collections import deque
${GRAPH}
seen = {'A'}
q = deque([('A', 0)])
dist = {}
while q:
    node, d = q.popleft()
    dist[node] = d
    for nxt in graph[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append((nxt, d + 1))
print(dist)`,
};

async function runCode(page) {
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  // these checks step line by line: a traversal opens stepping by events (events.smoke.js), so switch to Lines
  if (await page.isVisible('#step-lines')) await page.click('#step-lines');
  return page.textContent('#scratch-status');
}
const goto = (page, k) => page.evaluate((i) => { const s = document.getElementById('scratch-scrub'); s.value = String(i); s.dispatchEvent(new Event('input')); }, k);

// the facts of one run, labels unquoted ('A' → A)
const facts = (page) => page.evaluate(() => {
  const G = window.scratchRun.graph; if (!G) return null;
  const u = (r) => (r == null ? r : String(r).replace(/'/g, '')), e = (x) => x && x.split('>').map(u).join('>');
  const fr = G.frames, last = fr[fr.length - 1];
  return {
    arrivals: fr.filter((f) => f.arrival).map((f) => u(f.cur)),
    walked: fr.map((f) => e(f.walked)).filter(Boolean),
    skipped: last.skipped.map(e),
    counts: Object.fromEntries(Object.entries(last.counts).map(([k, v]) => [u(k), v])),
    rejectedNow: fr.map((f, k) => [k, f]).filter(([, f]) => f.rejectedNow).map(([k, f]) => [k, u(f.cur)]),
    rejectedArrivals: fr.filter((f) => f.rejected && f.arrival).length,
    returns: fr.filter((f) => f.returned).length,
    visitEvents: G.events.filter((x) => x.type === 'node_visit').map((x) => x.id.replace('node:', '')),
    skipEvents: G.events.filter((x) => x.type === 'edge_skip').map((x) => `${x.from}>${x.to}`.replace(/node:/g, '')),
    // per frame: line, current, the frontier's nodes, states, walked edge
    tree: last.tree.map(e),
    per: fr.map((f, k) => ({ k, line: window.scratchRun.steps[k].line, cur: u(f.cur), arrival: f.arrival, walked: e(f.walked),
      waiting: f.waiting.map(u), states: Object.fromEntries(Object.entries(f.states).map(([n, v]) => [u(n), v])),
      frontier: f.frontier && { var: f.frontier.var, kind: f.frontier.kind, items: f.frontier.items.map((x) => u(x.key)), pushed: f.frontier.items.filter((x) => x.pushed).map((x) => u(x.key)), popped: f.frontier.popped.map(u) } })),
  };
});
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const ALL1 = { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 };
const sameCounts = (c) => same(Object.keys(c), Object.keys(ALL1)) && Object.values(c).every((v) => v === 1);

(async () => {
  const { page, close, logs } = await openPage('/scratch.html');
  try {
    await page.click('#type-graph');
    const out = {};
    for (const [name, code] of Object.entries(PROGS)) {
      await page.fill('#scratch-code', code);
      const st = await runCode(page);
      check(/^Ran/.test(st), `${name}: runs`, st);
      out[name] = await facts(page);
      check(!!out[name], `${name}: Graph mode builds graph frames`);
    }
    const { BFS, DFS_REC, DFS_STACK, BFS_TUPLE } = out;

    // ---- A: walked edges only on a call arriving from a caller whose node has that edge
    check(same(BFS.arrivals, ['A', 'B', 'C', 'D', 'E', 'F']) && BFS.arrivals.join('') === 'ABCDEF', 'BFS: arrives A B C D E F', BFS.arrivals);
    // an accepted pop walks from the popped copy's parent (the node current when it was pushed); never C>D or E>F
    check(BFS.walked.join(' ') === 'A>B A>C B>D C>E D>F', 'BFS: pops walk A>B A>C B>D C>E D>F (no C>D, no E>F)', BFS.walked);
    check(BFS_TUPLE.walked.join(' ') === 'A>B A>C B>D C>E D>F', 'BFS_TUPLE: pops walk A>B A>C B>D C>E D>F', BFS_TUPLE.walked);
    check(DFS_STACK.walked.join(' ') === 'A>C C>E E>F C>D A>B', 'DFS_STACK: accepted pops walk A>C C>E E>F C>D A>B (the rejected pops walk none)', DFS_STACK.walked);
    for (const [name, r] of Object.entries(out)) {
      const walkedAt = r.per.filter((f) => f.walked).map((f) => f.k), arrivedAt = r.per.filter((f) => f.arrival && f.cur !== 'A').map((f) => f.k);
      check(JSON.stringify(walkedAt) === JSON.stringify(arrivedAt), `${name}: every arrival but the start walks an edge, nothing else does`, [walkedAt, arrivedAt]);
    }
    check(DFS_REC.walked.join(' ') === 'A>B B>D D>F A>C C>E', 'DFS_REC: walked A>B B>D D>F A>C C>E', DFS_REC.walked);
    check(DFS_REC.arrivals.join('') === 'ABDFCE', 'DFS_REC: arrives A B D F C E', DFS_REC.arrivals);

    // ---- B: rejected neighbour checks, the same neighbour twice in a row included (D from B, then D from C)
    check(same(BFS.skipped, ['C>D', 'E>F']), 'BFS: skipped exactly C>D, E>F', BFS.skipped);
    check(same(DFS_REC.skipped, ['C>D', 'E>F']), 'DFS_REC: skipped exactly C>D, E>F', DFS_REC.skipped);
    check(same(BFS_TUPLE.skipped, ['C>D', 'E>F']), 'BFS_TUPLE: skipped exactly C>D, E>F', BFS_TUPLE.skipped);
    // the stack DFS checks nothing in its loop; its pushes of already-seen nodes (D>F, B>D) are thrown away at the pop
    check(same(DFS_STACK.skipped, ['D>F', 'B>D']), 'DFS_STACK: skipped exactly D>F, B>D (the pushes popped and rejected)', DFS_STACK.skipped);
    for (const [name, r] of Object.entries(out)) check(same(r.skipEvents, r.skipped), `${name}: edge_skip events = the skipped edges`, [r.skipEvents, r.skipped]);

    // ---- C: a rejected pop is not a visit
    check(sameCounts(DFS_STACK.counts), 'DFS_STACK: every node visited exactly once', DFS_STACK.counts);
    check(DFS_STACK.arrivals.join('') === 'ACEFDB', 'DFS_STACK: processed order A C E F D B', DFS_STACK.arrivals);
    check(JSON.stringify(DFS_STACK.rejectedNow.map(([, n]) => n)) === '["F","D"]', 'DFS_STACK: the pops of F and D are rejected', DFS_STACK.rejectedNow);
    check(DFS_STACK.rejectedArrivals === 0, 'DFS_STACK: a rejected frame is never an arrival');
    for (const [name, r] of Object.entries(out)) {
      check(same(r.visitEvents, ['A', 'B', 'C', 'D', 'E', 'F']) && r.visitEvents.length === 6, `${name}: one node_visit per node`, r.visitEvents);
      if (name !== 'DFS_STACK') check(r.rejectedNow.length === 0, `${name}: no rejected pops`, r.rejectedNow);
      check(sameCounts(r.counts), `${name}: counts all 1`, r.counts);
    }
    // drawn: the rejected pop's header and node; no ×2 badge, no "again", no revisit mark anywhere
    await page.fill('#scratch-code', PROGS.DFS_STACK);
    await runCode(page);
    const [kF] = DFS_STACK.rejectedNow[0];
    await goto(page, kF);
    const drawn = await page.evaluate(() => ({
      head: document.getElementById('scratch-graph-head').textContent,
      cls: document.querySelector('#scratch-graph [data-node="F"]').getAttribute('class'),
    }));
    check(/at F \(already seen — skipped\)/.test(drawn.head), 'DFS_STACK: header says "at F (already seen — skipped)"', drawn.head);
    check(/\brejected\b/.test(drawn.cls) && !/revisit/.test(drawn.cls), 'DFS_STACK: F gets the rejected class, not a revisit', drawn.cls);
    let again = [];
    const n = await page.evaluate(() => window.scratchRun.steps.length);
    for (let k = 0; k < n; k++) {
      await goto(page, k);
      const s = await page.evaluate(() => ({ head: document.getElementById('scratch-graph-head').textContent, badges: document.querySelectorAll('#scratch-graph .sp-badge, #scratch-graph .revisit-now, #scratch-graph .revisited').length }));
      if (/again/.test(s.head) || s.badges) again.push([k, s.head]);
    }
    check(!again.length, 'DFS_STACK: no step shows a ×2 badge, a revisit or "visit 2 — again"', again.slice(0, 3));
    await goto(page, kF + 4);   // the next pop (B) is a plain arrival again
    check(!/skipped\)/.test(await page.textContent('#scratch-graph-head')), 'DFS_STACK: the next pop is a normal visit', await page.textContent('#scratch-graph-head'));

    // ---- G2: the frontier (waiting), node states, discovery (tree) edges, the frontier strip
    const TREES = { BFS: 'A>B A>C B>D C>E D>F', BFS_TUPLE: 'A>B A>C B>D C>E D>F', DFS_REC: 'A>B B>D D>F A>C C>E', DFS_STACK: 'A>C C>E E>F C>D A>B' };
    for (const [name, r] of Object.entries(out)) check(same(r.tree, TREES[name].split(' ')) && r.tree.length === 5, `${name}: tree edges = ${TREES[name]}`, r.tree);
    const lastA = (r) => r.per.filter((f) => f.cur === 'A').pop();   // A's neighbour loop is over: just before the next pop
    for (const name of ['BFS', 'BFS_TUPLE']) {
      const f = lastA(out[name]);
      check(f.waiting.join() === 'B,C', `${name}: after A's loop, waiting [B, C]`, f.waiting);
      check(f.states.A === 'current' && f.states.B === 'waiting' && f.states.C === 'waiting' && !f.states.D, `${name}: after A's loop, A current, B and C waiting, D untouched`, f.states);
      const fB = out[name].per.find((x) => x.arrival && x.cur === 'B');
      check(fB.waiting.join() === 'C' && fB.states.A === 'done' && fB.states.C === 'waiting', `${name}: B popped — waiting [C], A done`, [fB.waiting, fB.states]);
    }
    {
      const f = lastA(DFS_STACK);
      check(f.waiting.join() === 'B,C' && f.states.B === 'waiting' && f.states.C === 'waiting', 'DFS_STACK: after A\'s loop, waiting [B, C] (bottom → top)', f);
      const fF = DFS_STACK.per.find((x) => x.arrival && x.cur === 'F');
      check(fF.waiting.join() === 'B,D' && fF.states.D === 'waiting' && fF.states.E === 'done', 'DFS_STACK: F popped — waiting [B, D], E done', fF);
      const fB = DFS_STACK.per.find((x) => x.arrival && x.cur === 'B');
      check(fB.waiting.length === 0 && ['A', 'C', 'D', 'E', 'F'].every((n) => fB.states[n] === 'done'), 'DFS_STACK: B popped last — nothing waiting, the rest done', fB);
    }
    // found: in the seen set, not yet pushed (between seen.add(nxt) and q.append(nxt))
    check(BFS.per.some((f) => f.states.B === 'found' && f.waiting.length === 0), 'BFS: B is "found" between seen.add and the append');
    // recursive DFS: no frontier, nothing waiting; ancestors on the call stack stay done
    check(DFS_REC.per.every((f) => !f.frontier && f.waiting.length === 0), 'DFS_REC: no frontier, nothing waiting');
    const fD = DFS_REC.per.find((f) => f.arrival && f.cur === 'D');
    check(fD.states.A === 'done' && fD.states.B === 'done' && fD.states.D === 'current', 'DFS_REC: at D, ancestors A and B are done', fD.states);
    for (const [name, r] of Object.entries(out)) check(r.per.every((f) => Object.entries(f.states).every(([n, st]) => st !== 'waiting' || f.waiting.includes(n))), `${name}: a waiting node is always in the frontier`);

    // drawn: states, fills, tree edges and the strip
    const dom = (page) => page.evaluate(() => {
      const strip = document.getElementById('scratch-frontier');
      return {
        nodes: Object.fromEntries([...document.querySelectorAll('#scratch-graph [data-node]')].map((g) => [g.dataset.node,
          { state: g.dataset.state, filled: !!g.querySelector('.sp-fill'), visited: g.classList.contains('visited') }])),
        tree: [...document.querySelectorAll('#scratch-graph .sp-edge.tree')].map((x) => x.dataset.edge.replace(/'/g, '')),
        strip: strip && { head: document.getElementById('scratch-frontier-head').textContent,
          chips: [...strip.querySelectorAll('.sp-chip')].map((c) => (c.classList.contains('popped') ? '-' : c.classList.contains('pushed') ? '+' : '') + c.textContent) },
        dictKept: !!document.querySelector('#scratch-render > #scratch-frontier + #scratch-dict'),
      };
    });
    await page.fill('#scratch-code', PROGS.BFS);
    await runCode(page);
    await goto(page, lastA(BFS).k);
    let d = await dom(page);
    check(d.nodes.B.state === 'waiting' && d.nodes.C.state === 'waiting' && !d.nodes.B.filled && !d.nodes.C.filled && !d.nodes.B.visited && !d.nodes.C.visited,
      'BFS drawn: after A\'s loop, B and C are waiting rings, not filled', d.nodes);
    check(d.nodes.A.state === 'current' && d.nodes.A.filled, 'BFS drawn: A current (filled, token)', d.nodes.A);
    check(d.strip && d.strip.head === 'q — queue, next out ←' && d.strip.chips.join() === 'B,C', 'BFS strip: "q — queue, next out ←" [B, C]', d.strip);
    await goto(page, BFS.per.find((f) => f.arrival && f.cur === 'B').k);
    d = await dom(page);
    check(d.strip.chips.join() === '-B,C' && d.nodes.A.state === 'done' && d.nodes.A.filled, 'BFS strip: popping B marks B popped at the front, C left; A done (filled)', [d.strip, d.nodes.A]);
    check(same(d.tree, ['A>B']), 'BFS drawn: tree A>B after B is popped', d.tree);
    await goto(page, BFS.per.find((f) => f.frontier && f.frontier.pushed.includes('D')).k);
    d = await dom(page);
    check(d.strip.chips.join() === 'C,+D', 'BFS strip: D pushed behind C, marked', d.strip);
    await goto(page, BFS.per.find((f) => f.states.B === 'found').k);
    d = await dom(page);
    check(d.nodes.B.state === 'found' && !d.nodes.B.filled, 'BFS drawn: a found node is not filled', d.nodes.B);
    await goto(page, BFS.per.length - 1);
    d = await dom(page);
    check(same(d.tree, TREES.BFS.split(' ')), 'BFS drawn: the tree edges at the end', d.tree);
    check(d.strip && d.strip.chips.length === 0, 'BFS strip: empty at the end', d.strip);

    await page.fill('#scratch-code', PROGS.BFS_TUPLE);
    await runCode(page);
    await goto(page, lastA(BFS_TUPLE).k);
    d = await dom(page);
    check(d.strip && d.strip.chips.join(' ') === '(B, 1) (C, 1)' && !d.nodes.B.filled && d.nodes.C.state === 'waiting', 'BFS_TUPLE strip: (B, 1) (C, 1); B, C not filled', [d.strip, d.nodes]);
    check(d.dictKept, 'BFS_TUPLE: the dict view (dist) stays under the graph, after the strip');

    await page.fill('#scratch-code', PROGS.DFS_STACK);
    await runCode(page);
    await goto(page, DFS_STACK.per.find((f) => f.arrival && f.cur === 'C').k);
    d = await dom(page);
    check(d.strip && d.strip.head === 'stack — stack, top →' && d.strip.chips.join() === 'B,-C', 'DFS_STACK strip: "stack — stack, top →", B then C popped off the top', d.strip);
    await goto(page, DFS_STACK.per.find((f) => f.frontier && f.frontier.pushed.includes('E')).k);
    d = await dom(page);
    check(d.strip.chips.join() === 'B,D,+E', 'DFS_STACK strip: E pushed on top of B, D', d.strip);
    await goto(page, DFS_STACK.rejectedNow[0][0]);
    d = await dom(page);
    check(d.strip.chips.join() === 'B,D,-F' || d.strip.chips.join() === 'B,-F', 'DFS_STACK strip: the rejected F pop is marked popped', d.strip);
    await goto(page, DFS_STACK.per.length - 1);
    d = await dom(page);
    check(same(d.tree, TREES.DFS_STACK.split(' ')), 'DFS_STACK drawn: the tree edges at the end', d.tree);

    await page.fill('#scratch-code', PROGS.DFS_REC);
    await runCode(page);
    let strips = 0;
    for (let k = 0; k < DFS_REC.per.length; k++) { await goto(page, k); if (await page.$('#scratch-frontier')) strips++; }
    check(strips === 0, 'DFS_REC: no frontier strip at any step', strips);
    await goto(page, DFS_REC.per.length - 1);
    d = await dom(page);
    check(same(d.tree, TREES.DFS_REC.split(' ')) && Object.values(d.nodes).every((x) => x.filled), 'DFS_REC drawn: tree = its call edges, every node filled at the end', d);

    // ---- G3: the checks and which way each went (steps + the worker's branches; never variable names)
    const decs = (page) => page.evaluate(() => {
      const R = window.scratchRun, u = (r) => (r == null ? '' : String(r).replace(/'/g, ''));
      return R.decisions.map((d, k) => d && { k, line: d.line, test: d.test, value: d.value, nxt: u((R.steps[k].after || {}).nxt), node: u((R.steps[k].after || {}).node),
        check: R.graph && R.graph.frames[k].check ? `${u(R.graph.frames[k].check.edge.split('>')[0])}>${u(R.graph.frames[k].check.edge.split('>')[1])}:${R.graph.frames[k].check.value ? 'yes' : 'no'}` : null }).filter(Boolean);
    });
    const seq = (ds, test, key) => ds.filter((d) => d.test === test).map((d) => (key ? `${d[key]} ` : '') + (d.value ? 'T' : 'F')).join(', ');
    const editor = (page) => page.evaluate(() => {
      const tag = document.querySelector('#scratch-backdrop .sp-verdict'), note = document.getElementById('scratch-decision');
      const row = tag && tag.parentElement, rows = [...document.querySelectorAll('#scratch-backdrop .sp-bline')], gl = [...document.querySelectorAll('#scratch-gutter .sp-gl')];
      return { tag: tag && { text: tag.textContent, cls: tag.className, line: Number(row.dataset.line), cur: row.classList.contains('cur'), lineText: row.firstChild.textContent },
        note: note && note.textContent, head: document.querySelector('#scratch-vars-body > p').textContent, tags: document.querySelectorAll('#scratch-backdrop .sp-verdict').length,
        // the tag is out of the text's flow: every backdrop line still sits level with its gutter number, and the
        // lines' heights are those of a step with no tag (compared by the caller)
        aligned: rows.every((d, k) => Math.abs(d.getBoundingClientRect().top - gl[k].getBoundingClientRect().top) < 1.5),
        heights: rows.map((d) => Math.round(d.getBoundingClientRect().height * 10) / 10).join(),
        taH: document.getElementById('scratch-code').scrollHeight, bdH: document.getElementById('scratch-backdrop').scrollHeight,
        edges: Object.fromEntries([...document.querySelectorAll('#scratch-graph .sp-edge.check-yes, #scratch-graph .sp-edge.check-no')].map((x) => [x.dataset.edge.replace(/'/g, ''), x.classList.contains('check-yes') ? 'yes' : 'no'])),
        heads: document.querySelectorAll('#scratch-graph .sp-head.check-yes, #scratch-graph .sp-head.check-no').length };
    });
    const G3 = {};
    for (const name of Object.keys(PROGS)) { await page.fill('#scratch-code', PROGS[name]); await runCode(page); G3[name] = await decs(page); }
    check(seq(G3.BFS, 'nxt not in seen', 'nxt') === 'B T, C T, D T, D F, E T, F T, F F', 'BFS: `if nxt not in seen` went B T, C T, D T, D F, E T, F T, F F', seq(G3.BFS, 'nxt not in seen', 'nxt'));
    check(seq(G3.BFS, 'q') === 'T, T, T, T, T, T, F', 'BFS: `while q` True ×6 then False once', seq(G3.BFS, 'q'));
    check(G3.BFS.every((d) => d.line === (d.test === 'q' ? 6 : 10)), 'BFS: the checks are on lines 6 (while) and 10 (if)', G3.BFS.map((d) => d.line));
    check(seq(G3.BFS_TUPLE, 'nxt not in seen', 'nxt') === 'B T, C T, D T, D F, E T, F T, F F', 'BFS_TUPLE: the same neighbour checks', seq(G3.BFS_TUPLE, 'nxt not in seen', 'nxt'));
    check(seq(G3.DFS_STACK, 'node in seen', 'node') === 'A F, C F, E F, F F, D F, F T, B F, D T', 'DFS_STACK: `if node in seen` True exactly twice (F, D), over pops A C E F D F B D', seq(G3.DFS_STACK, 'node in seen', 'node'));
    check(seq(G3.DFS_STACK, 'stack') === 'T, T, T, T, T, T, T, T, F', 'DFS_STACK: `while stack` True for each of the 8 pops, then False (the run\'s last step)', seq(G3.DFS_STACK, 'stack'));
    check(seq(G3.DFS_REC, 'nxt not in seen', 'nxt') === 'B T, D T, F T, C T, D F, E T, F F', 'DFS_REC: `if nxt not in seen` False for the C>D and E>F checks only', seq(G3.DFS_REC, 'nxt not in seen', 'nxt'));
    const CHECKS = 'A>B:yes A>C:yes B>D:yes C>D:no C>E:yes D>F:yes E>F:no';
    for (const name of ['BFS', 'BFS_TUPLE']) check(G3[name].map((d) => d.check).filter(Boolean).join(' ') === CHECKS, `${name}: neighbour checks ${CHECKS}`, G3[name].map((d) => d.check));
    check(G3.DFS_REC.map((d) => d.check).filter(Boolean).join(' ') === 'A>B:yes B>D:yes D>F:yes A>C:yes C>D:no C>E:yes E>F:no', 'DFS_REC: neighbour checks in call order, C>D and E>F rejected', G3.DFS_REC.map((d) => d.check));
    check(G3.DFS_STACK.every((d) => !d.check), 'DFS_STACK: the pop guard decides no edge (its test reads the popped node, not a neighbour)', G3.DFS_STACK.map((d) => d.check));
    check(G3.BFS.filter((d) => d.test === 'q').every((d) => !d.check), 'BFS: `while q` decides no edge', null);

    // drawn: BFS at the D-False check (C>D), the D-True check before it (B>D) and the while's exit
    await page.fill('#scratch-code', PROGS.BFS);
    await runCode(page);
    const dF = G3.BFS.find((d) => d.test === 'nxt not in seen' && d.nxt === 'D' && !d.value), dT = G3.BFS.find((d) => d.test === 'nxt not in seen' && d.nxt === 'D' && d.value);
    await goto(page, dF.k);
    let ed = await editor(page);
    check(ed.tag && ed.tag.text === '→ False' && /\bno\b/.test(ed.tag.cls) && ed.tag.line === 10 && ed.tag.cur && ed.tags === 1, 'BFS editor: at the D-False check, line 10 carries "→ False" (class no)', ed.tag);
    check(ed.tag && ed.tag.lineText === '        if nxt not in seen:', 'BFS editor: the tag follows the line\'s own text, which is unchanged', ed.tag);
    check(ed.note === 'line 10: nxt not in seen → False' && ed.head === 'Step 30 of 55 · line 10: nxt not in seen → False', 'BFS: the Decision note "line 10: nxt not in seen → False", on the step header\'s line', ed);
    check(JSON.stringify(ed.edges) === '{"C>D":"no"}' && ed.heads === 1, 'BFS drawn: the C>D edge is check-no at that step, no other edge is checked', ed.edges);
    const tagged = ed;
    if (SHOTS) await page.screenshot({ path: require('path').join(SHOTS, 'bfs-d-false.png') });
    await goto(page, dT.k);
    ed = await editor(page);
    check(ed.tag && ed.tag.text === '→ True' && /\byes\b/.test(ed.tag.cls) && ed.note === 'line 10: nxt not in seen → True', 'BFS editor: at the D-True check, "→ True" (class yes) and its note', ed);
    check(JSON.stringify(ed.edges) === '{"B>D":"yes"}', 'BFS drawn: the B>D edge is check-yes at that step', ed.edges);
    await goto(page, dT.k + 1);   // the body line: no check on this step
    ed = await editor(page);
    check(!ed.tag && !ed.note && Object.keys(ed.edges).length === 0, 'BFS: a step that is not a check shows no tag, note or checked edge', ed);
    check(tagged.aligned && tagged.heights === ed.heights && tagged.bdH === ed.bdH, 'BFS editor: the tag shifts no line (lines level with the gutter, heights as with no tag)', [tagged, ed]);
    await goto(page, G3.BFS.filter((d) => d.test === 'q').pop().k);
    ed = await editor(page);
    check(ed.tag && ed.tag.text === '→ False' && ed.tag.line === 6 && ed.note === 'line 6: q → False', 'BFS editor: the while\'s exit shows "→ False" on line 6', ed);
    // the pop guard: the note says the guard's body ran (the node was rejected), the node keeps G1's rejected mark
    await page.fill('#scratch-code', PROGS.DFS_STACK);
    await runCode(page);
    await goto(page, G3.DFS_STACK.find((d) => d.test === 'node in seen' && d.value).k);
    ed = await editor(page);
    const guard = await page.evaluate(() => ({ head: document.getElementById('scratch-graph-head').textContent, rejected: window.scratchRun.graph.frames[window.scratchRun.current].rejected }));
    check(ed.note === 'line 6: node in seen → True' && ed.tag && ed.tag.text === '→ True', 'DFS_STACK: the rejected pop\'s guard shows "node in seen → True"', ed);
    check(guard.rejected && /at F \(already seen — skipped\)/.test(guard.head) && Object.keys(ed.edges).length === 0, 'DFS_STACK: the node is the rejected one (G1\'s mark), no edge is checked', [guard, ed.edges]);

    // the decision function itself, on made-up steps: a test that calls (its resume decides), a test that raised into
    // an except around it, a frame that returned from a False check, an uncaught error, a one-line check
    const unit = await page.evaluate(() => {
      const B = (line, body, extra) => Object.assign({ line, kind: 'if', test: 't', names: [], body, orelse: null, handlers: [] }, extra);
      const v = (ds) => ds.map((d) => (d ? (d.value ? 'T' : 'F') : '-')).join('');
      return {
        call: v(window.scratchDecisions([{ line: 2, calls: true }, { line: 9 }, { line: 2, resume: true }, { line: 3 }], [B(2, [3, 3])], [{ depth: 1 }, { depth: 2 }, { depth: 1 }, { depth: 1 }])),
        raised: v(window.scratchDecisions([{ line: 2 }, { line: 6 }], [B(2, [3, 3], { handlers: [[5, 6]] })], [{ depth: 1 }, { depth: 1 }])),
        returned: v(window.scratchDecisions([{ line: 2 }, { line: 3, resume: true }], [B(2, [3, 3])], [{ depth: 2 }, { depth: 1 }])),
        unwound: v(window.scratchDecisions([{ line: 2 }, { line: 7 }], [B(2, [3, 3])], [{ depth: 2 }, { depth: 1 }])),
        error: v(window.scratchDecisions([{ line: 2, error: { type: 'KeyError' } }], [B(2, [3, 3])], [{ depth: 1 }])),
        ended: v(window.scratchDecisions([{ line: 1 }, { line: 2 }], [B(2, [3, 3])], [{ depth: 1 }, { depth: 1 }])),
        oneLine: v(window.scratchDecisions([{ line: 2 }, { line: 3 }], [B(2, [2, 2])], [{ depth: 1 }, { depth: 1 }])),
        noStacks: v(window.scratchDecisions([{ line: 2 }, { line: 3 }, { line: 2 }, { line: 4 }], [B(2, [3, 3])], null)),
      };
    });
    check(JSON.stringify(unit) === JSON.stringify({ call: '--T-', raised: '--', returned: 'F-', unwound: '--', error: '-', ended: '-F', oneLine: '--', noStacks: 'T-F-' }),
      'decisions: a calling test decides on its resume; raised / unwound / errored / one-line tests decide nothing; a return or the run ending is False', unit);

    // List mode: the editor's tag and note for an if / else inside a for loop
    await page.click('#type-list');
    await page.fill('#scratch-code', 'nums = [3, -1, 4]\npos = []\nfor v in nums:\n    if v > 0:\n        pos.append(v)\n    else:\n        pos.append(0)\nprint(pos)');
    check(/^Ran/.test(await runCode(page)), 'List: the if / else program runs');
    const L = await page.evaluate(() => window.scratchRun.decisions.map((d, k) => d && { k, line: d.line, test: d.test, value: d.value }).filter(Boolean));
    check(L.map((d) => `${d.line}:${d.test}:${d.value ? 'T' : 'F'}`).join(' ') === '4:v > 0:T 4:v > 0:F 4:v > 0:T', 'List: `if v > 0` went True, False, True', L);
    check(await page.evaluate(() => !window.scratchRun.graph && document.body.dataset.scratchType === 'list'), 'List: no graph device in List mode');
    await goto(page, L[1].k);
    ed = await editor(page);
    check(ed.tag && ed.tag.text === '→ False' && /\bno\b/.test(ed.tag.cls) && ed.tag.line === 4 && ed.note === 'line 4: v > 0 → False', 'List editor: -1 → line 4 "→ False" and its note', ed);
    const listTagged = ed;
    await goto(page, L[2].k);
    ed = await editor(page);
    check(ed.tag && ed.tag.text === '→ True' && /\byes\b/.test(ed.tag.cls) && ed.note === 'line 4: v > 0 → True', 'List editor: 4 → line 4 "→ True"', ed);
    await goto(page, L[2].k + 1);
    ed = await editor(page);
    check(!ed.tag, 'List editor: the body step has no tag');
    check(listTagged.aligned && listTagged.heights === ed.heights, 'List editor: the tag shifts no line', [listTagged, ed]);
    await page.click('#type-graph');

    // ---- G4: the token moves only along edges the code took; the path from the start to the current node
    // step forward one step at a time from the start; record each token move (data-path / data-points, the token's
    // running keyframes as distinct positions)
    const tokenState = (page) => page.evaluate(() => {
      const t = document.querySelector('#scratch-graph .sp-token');
      if (!t) return null;
      const anim = t.getAnimations().find((a) => a.id === 'sp-motion');
      const kf = anim ? new Set(anim.effect.getKeyframes().map((x) => x.transform)).size : 0;
      return { k: window.scratchRun.current, at: t.dataset.token.replace(/'/g, ''), path: t.dataset.path ? t.dataset.path.replace(/'/g, '') : null, points: t.dataset.points == null ? null : Number(t.dataset.points), kf };
    });
    const moves = async (page) => {
      const n = await page.evaluate(() => window.scratchRun.steps.length), out = [];
      await goto(page, 0);
      let at = (await tokenState(page) || {}).at;
      for (let k = 1; k < n; k++) {
        await page.click('#ctl-fwd');
        const t = await tokenState(page);
        if (t && at && t.at !== at) out.push(t);   // a move from a node (not the token's first appearance)
        if (t) at = t.at;
      }
      return out;
    };
    const pathsOf = (ms) => ms.map((m) => m.path).join(' ');
    const G4 = {};
    for (const name of Object.keys(PROGS)) { await page.fill('#scratch-code', PROGS[name]); await runCode(page); G4[name] = await moves(page); }
    for (const [name, ms] of Object.entries(G4)) {
      check(ms.length > 0 && ms.every((m) => m.points !== null && m.points <= 2 && m.kf <= 2), `${name}: every token move uses at most 2 keyframe positions (one edge, or a fade)`, ms.filter((m) => !(m.points <= 2 && m.kf <= 2)));
      check(ms.every((m) => /^(edge|back):\w>\w$|^fade$/.test(m.path)), `${name}: every move is recorded as edge / back / fade`, ms.map((m) => m.path));
    }
    // BFS: only A>B starts where the token is; popping C after finishing B (and the rest) fades, never slides back through A
    for (const name of ['BFS', 'BFS_TUPLE']) check(pathsOf(G4[name]) === 'edge:A>B fade fade fade fade', `${name}: token moves edge:A>B, then fades for C D E F`, pathsOf(G4[name]));
    check(pathsOf(G4.DFS_REC) === 'edge:A>B edge:B>D edge:D>F back:F>D back:D>B back:B>A edge:A>C edge:C>E back:E>C back:C>A',
      'DFS_REC: calls travel their edge, returns travel back up the tree edge (back:F>D …)', pathsOf(G4.DFS_REC));
    check(pathsOf(G4.DFS_STACK) === 'edge:A>C edge:C>E edge:E>F fade fade fade fade',
      'DFS_STACK: A>C C>E E>F travel; the C>D pop from F, the rejected F pop, the A>B pop and the rejected D pop fade', pathsOf(G4.DFS_STACK));
    const rejK = DFS_STACK.rejectedNow.map(([k]) => k);
    check(rejK.every((k) => G4.DFS_STACK.some((m) => m.k === k && m.path === 'fade')), 'DFS_STACK: each rejected pop fades', [rejK, G4.DFS_STACK]);
    // a scrubber jump and a step back fade (BFS: from the first step at A to the B pop is several steps; then one step back)
    await page.fill('#scratch-code', PROGS.BFS);
    await runCode(page);
    const kB = BFS.per.find((f) => f.arrival && f.cur === 'B').k;
    await goto(page, BFS.per.find((f) => f.cur === 'A').k);
    await goto(page, kB);
    let ts = await tokenState(page);
    check(ts.at === 'B' && ts.path === 'fade' && ts.kf <= 2, 'BFS: a scrubber jump onto the B pop fades (no travel)', ts);
    await page.click('#ctl-back');
    ts = await tokenState(page);
    check(ts.at === 'A' && ts.path === 'fade', 'BFS: stepping back from B to A fades', ts);
    await page.click('#ctl-fwd');
    ts = await tokenState(page);
    check(ts.at === 'B' && ts.path === 'edge:A>B' && ts.points === 2, 'BFS: stepping forward onto the B pop travels A>B', ts);

    // the path to the start, per frame (from discovery parents / the call chain) and drawn
    const pathAt = (page) => page.evaluate(() => {
      const R = window.scratchRun, f = R.graph.frames[R.current], u = (r) => String(r).replace(/'/g, '');
      return { nodes: f.pathNodes.map(u).join(' → '), path: f.path.map((e) => e.split('>').map(u).join('>')),
        head: document.getElementById('scratch-graph-head').textContent,
        edges: [...document.querySelectorAll('#scratch-graph .sp-edge.on-path')].map((x) => x.dataset.edge.replace(/'/g, '')),
        heads: document.querySelectorAll('#scratch-graph .sp-head.on-path').length,
        onNodes: [...document.querySelectorAll('#scratch-graph .sp-node.on-path')].map((x) => x.dataset.node.replace(/'/g, '')) };
    });
    const PATHS = { BFS: { E: 'A C E', F: 'A B D F' }, BFS_TUPLE: { E: 'A C E', F: 'A B D F' }, DFS_REC: { F: 'A B D F', E: 'A C E' }, DFS_STACK: { D: 'A C D', B: 'A B' } };
    for (const [name, want] of Object.entries(PATHS)) {
      await page.fill('#scratch-code', PROGS[name]);
      await runCode(page);
      for (const [node, nodes] of Object.entries(want)) {
        await goto(page, out[name].per.find((f) => f.arrival && f.cur === node).k);
        const p = await pathAt(page), ns = nodes.split(' '), es = ns.slice(1).map((n, i) => `${ns[i]}>${n}`);
        check(p.nodes === ns.join(' → ') && same(p.path, es), `${name}: at the ${node} arrival f.path = ${ns.join(' → ')}`, p);
        check(p.head.endsWith(` · path ${ns.join(' → ')}`), `${name}: header ends "· path ${ns.join(' → ')}"`, p.head);
        check(same(p.edges, es) && p.heads === es.length && same(p.onNodes, ns), `${name}: .on-path edges ${es.join(' ')} and nodes ${nodes}`, p);
      }
    }
    // the start itself: a one-node path draws nothing and says nothing
    await page.fill('#scratch-code', PROGS.BFS);
    await runCode(page);
    await goto(page, lastA(BFS).k);
    let p0 = await pathAt(page);
    check(p0.nodes === 'A' && !/path/.test(p0.head) && !p0.edges.length && !p0.onNodes.length, 'BFS: at A, no path suffix and no .on-path marks', p0);
    // DFS_REC: after F returns to D, the path is the call chain A → B → D
    await page.fill('#scratch-code', PROGS.DFS_REC);
    await runCode(page);
    const kBack = (await page.evaluate(() => window.scratchRun.graph.frames.findIndex((f) => f.returned)));
    await goto(page, kBack);
    p0 = await pathAt(page);
    check(p0.nodes === 'A → B → D' && /\(back\) · path A → B → D$/.test(p0.head), 'DFS_REC: back at D after F, path A → B → D', p0);

    // reduced motion: nothing animates, the move is still recorded, the path highlight is static
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.fill('#scratch-code', PROGS.BFS);
    await runCode(page);
    const kF2 = BFS.per.find((f) => f.arrival && f.cur === 'F').k;
    await goto(page, kF2 - 1);
    await page.click('#ctl-fwd');
    const rm = await page.evaluate(() => ({ anims: document.querySelectorAll('#scratch-graph *').length && [...document.querySelectorAll('#scratch-graph *')].reduce((n, x) => n + x.getAnimations().filter((a) => a.id === 'sp-motion').length, 0),
      path: document.querySelector('#scratch-graph .sp-token').dataset.path, edges: document.querySelectorAll('#scratch-graph .sp-edge.on-path').length }));
    check(rm.anims === 0 && rm.path === 'fade' && rm.edges === 3, 'reduced motion: no token / fill animation, the path (3 edges) still drawn', rm);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    if (SHOTS) {
      await page.fill('#scratch-code', PROGS.BFS);
      await runCode(page);
      await goto(page, kF2);
      await page.waitForTimeout(600);
      await (await page.$('#scratch-render')).screenshot({ path: require('path').join(SHOTS, 'bfs-f-path.png') });
    }

    // ---- D: recursive DFS otherwise as before
    check(DFS_REC.returns === 5, 'DFS_REC: five returns shown as back', DFS_REC.returns);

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
