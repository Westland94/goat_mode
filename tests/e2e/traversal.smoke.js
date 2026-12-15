// Scratch Pad traversal smoke test: Graph mode over BFS (deque), recursive DFS, stack DFS (with a rejected-pop
// `continue`) and BFS over (node, dist) tuples, on one small graph. Checks the graph frames built from the trace + the
// worker's static walk roles: walked edges only on calls, skipped (rejected) edges, visit counts, rejected pops, and
// the stage events (node_visit / edge_skip) agreeing with the frames; the frontier (waiting nodes, node states), the
// discovery (tree) edges and the frontier strip under the map.
// node tests/e2e/traversal.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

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
