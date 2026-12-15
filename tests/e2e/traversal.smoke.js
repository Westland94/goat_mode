// Scratch Pad traversal smoke test: Graph mode over BFS (deque), recursive DFS, stack DFS (with a rejected-pop
// `continue`) and BFS over (node, dist) tuples, on one small graph. Checks the graph frames built from the trace + the
// worker's static walk roles: walked edges only on calls, skipped (rejected) edges, visit counts, rejected pops, and
// the stage events (node_visit / edge_skip) agreeing with the frames.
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
    check(BFS.walked.length === 0, 'BFS: a pop walks no edge (no C>D, no E>F)', BFS.walked);
    check(BFS_TUPLE.walked.length === 0, 'BFS_TUPLE: a pop walks no edge', BFS_TUPLE.walked);
    check(DFS_STACK.walked.length === 0, 'DFS_STACK: a pop walks no edge', DFS_STACK.walked);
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
