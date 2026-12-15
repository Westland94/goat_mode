// Scratch Pad events smoke test: a graph traversal steps by its meaningful moments (events) with one plain-English
// caption above the map. Checks the event sequences (kind + node) built from the graph frames for BFS, recursive DFS,
// stack DFS and BFS over (node, dist) tuples (in Auto mode, with the graph under another name too), caption texts,
// the "Step by: Events | Lines" toggle (graph runs only), the counter, Step / keys / scrubber / Play moving event to
// event, switching modes keeping your place, the token travelling event to event, and no page errors.
// node tests/e2e/events.smoke.js   (exit code 1 on failure; SHOTS=<dir> saves bfs-events-check-no.png and
// dfs-rec-events-back.png)
const path = require('path');
const { openPage } = require('./harness');
const SHOTS = process.env.SHOTS;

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
// the same BFS with the graph called something else (Auto finds it by use)
PROGS.BFS_RENAMED = PROGS.BFS.replace('graph = {', 'roads = {').replace('graph[node]', 'roads[node]');

const SEQ = {
  BFS: 'take A; add B; add C; take B; add D; take C; check-no D; add E; take D; add F; take E; check-no F; take F; end',
  DFS_REC: 'take A; take B; take D; take F; back D; back B; back A; take C; check-no D; take E; check-no F; back C; back A; end',
  DFS_STACK: 'take A; add B,C; take C; add D,E; take E; add F; take F; take D; add F; reject F; take B; add D; reject D; end',
};
SEQ.BFS_TUPLE = SEQ.BFS; SEQ.BFS_RENAMED = SEQ.BFS;

async function runCode(page, code) {
  await page.fill('#scratch-code', code);
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}
const scrub = (page, i) => page.evaluate((v) => { const s = document.getElementById('scratch-scrub'); s.value = String(v); s.dispatchEvent(new Event('input')); }, i);
const seqOf = (page) => page.evaluate(() => (window.scratchRun.events || []).map((e) => (e.nodes.length ? `${e.kind} ${e.nodes.join(',')}` : e.kind)).join('; '));
const ui = (page) => page.evaluate(() => {
  const r = window.scratchRun, cap = document.getElementById('scratch-caption'), tok = document.querySelector('#scratch-graph .sp-token');
  return {
    stepno: document.getElementById('scratch-stepno').textContent.trim(),
    k: r.current, ev: r.evIndex,
    caption: cap.hidden ? null : cap.textContent, quiet: cap.classList.contains('quiet'), kind: cap.dataset.kind || null,
    toggle: !document.getElementById('scratch-stepby').hidden,
    events: document.getElementById('step-events').getAttribute('aria-checked'), lines: document.getElementById('step-lines').getAttribute('aria-checked'),
    scrubMax: document.getElementById('scratch-scrub').max, scrubVal: document.getElementById('scratch-scrub').value,
    back: document.getElementById('ctl-back').disabled, fwd: document.getElementById('ctl-fwd').disabled,
    graphStep: document.getElementById('scratch-graph') ? document.getElementById('scratch-graph').dataset.step : null,
    path: tok ? tok.dataset.path || null : null, token: tok ? tok.dataset.token : null,
  };
});

(async () => {
  const { page, close, logs } = await openPage('/scratch.html');
  try {
    // ---- A: the event sequences (Auto mode; the graph can be named anything)
    const evs = {};
    for (const [name, code] of Object.entries(PROGS)) {
      const st = await runCode(page, code);
      check(/^Ran/.test(st), `${name}: runs`, st);
      const seq = await seqOf(page);
      check(seq === SEQ[name], `${name}: events ${SEQ[name]}`, seq);
      evs[name] = await page.evaluate(() => window.scratchRun.events);
      // every event's k is a real step, in order, and the last one is the run's last step
      const ks = evs[name].map((e) => e.k), n = await page.evaluate(() => window.scratchRun.steps.length);
      check(ks.every((k, i) => i === 0 || k > ks[i - 1]) && ks[ks.length - 1] === n - 1, `${name}: event steps ascend and end on the last step`, ks);
    }
    check(evs.BFS.length === 14 && evs.DFS_REC.length === 14 && evs.DFS_STACK.length === 14, 'event counts: BFS 14, DFS_REC 14, DFS_STACK 14',
      [evs.BFS.length, evs.DFS_REC.length, evs.DFS_STACK.length]);

    // ---- B: captions, in the code's own words
    const cap = (name, i) => evs[name][i].caption;
    const CAPS = [
      ['BFS', 0, 'Took A off the queue q.'],
      ['BFS', 1, 'A checks B: nxt not in seen → True — added B to q.'],
      ['BFS', 5, 'Took C off the queue q (found from A).'],
      ['BFS', 6, 'C checks D: nxt not in seen → False, so D is skipped.'],
      ['BFS', 13, "Finished — printed ['A', 'B', 'C', 'D', 'E', 'F']"],
      ['BFS_RENAMED', 6, 'C checks D: nxt not in seen → False, so D is skipped.'],
      ['DFS_REC', 0, 'dfs starts at A.'],
      ['DFS_REC', 1, 'A checks B: nxt not in seen → True, so dfs moves to B (A → B).'],
      ['DFS_REC', 4, 'Back in dfs(D) — dfs(F) finished.'],
      ['DFS_REC', 12, 'Back in dfs(A) — dfs(C) finished.'],
      ['DFS_STACK', 1, 'Added B, C to the stack.'],
      ['DFS_STACK', 2, 'Popped C off the stack (found from A).'],
      ['DFS_STACK', 9, 'Popped F off the stack — already seen, so it’s skipped.'],
      ['DFS_STACK', 13, 'Finished.'],
      ['BFS_TUPLE', 3, 'Took B off the queue q (found from A).'],
    ];
    for (const [name, i, text] of CAPS) check(cap(name, i) === text, `${name} event ${i + 1}: "${text}"`, cap(name, i));

    // ---- C: the toggle, the counter, the caption's place — on BFS
    await runCode(page, PROGS.BFS);
    let u = await ui(page);
    check(u.toggle && u.events === 'true' && u.lines === 'false', 'BFS: Step by toggle shown, Events on by default', u);
    check(u.stepno === 'Event 1 of 14 · line 7' && u.k === evs.BFS[0].k, 'BFS: counter "Event 1 of 14 · line 7", on the first event\'s step', u);
    check(u.caption === 'Took A off the queue q.' && !u.quiet && u.kind === 'take', 'BFS: the caption names the first event, prominent', u);
    check(u.scrubMax === '13' && u.scrubVal === '0' && u.back && !u.fwd, 'BFS: scrubber spans the 14 events; Step back off at the first', u);
    const place = await page.evaluate(() => {
      const c = document.getElementById('scratch-caption'), head = document.getElementById('scratch-graph-head');
      return { inStage: c.parentElement.id === 'scratch-stage', next: c.nextElementSibling && c.nextElementSibling.id, live: c.getAttribute('aria-live'),
        size: parseFloat(getComputedStyle(c).fontSize), headSize: parseFloat(getComputedStyle(head).fontSize),
        above: c.getBoundingClientRect().bottom <= document.getElementById('scratch-graph').getBoundingClientRect().top };
    });
    check(place.inStage && place.next === 'scratch-render' && place.live === 'polite' && place.above, 'caption: in the structure panel, directly above the graph, aria-live polite', place);
    check(place.size > place.headSize, 'caption: larger than the graph header', place);

    // Step forward / keys / scrubber move event to event; the code line, variables and graph follow event k
    await page.click('#ctl-fwd');
    u = await ui(page);
    check(u.stepno === 'Event 2 of 14 · line 12' && u.k === evs.BFS[1].k && u.graphStep === String(evs.BFS[1].k) && u.kind === 'add', 'Step forward: Event 2 (add B), the graph at its step', u);
    await page.keyboard.press('ArrowRight');
    u = await ui(page);
    check(u.ev === 2 && u.stepno.startsWith('Event 3 of 14'), '→: Event 3', u);
    await page.keyboard.press('ArrowLeft');
    check((await ui(page)).ev === 1, '←: back to Event 2', await ui(page));
    await page.keyboard.press('End');
    u = await ui(page);
    check(u.ev === 13 && u.kind === 'end' && u.fwd && !u.back && u.stepno === 'Event 14 of 14 · line 13', 'End: the last event, Step forward off', u);
    await page.keyboard.press('Home');
    check((await ui(page)).ev === 0, 'Home: the first event', await ui(page));
    await scrub(page, 6);
    u = await ui(page);
    check(u.ev === 6 && u.k === evs.BFS[6].k && u.caption === 'C checks D: nxt not in seen → False, so D is skipped.' && u.kind === 'check-no', 'scrubber 6: Event 7 (C checks D → False)', u);
    const atCheck = await page.evaluate(() => ({ tag: (document.querySelector('#scratch-backdrop .sp-verdict') || {}).textContent || null, edge: [...document.querySelectorAll('#scratch-graph .sp-edge.check-no')].map((e) => e.dataset.edge) }));
    check(atCheck.tag === '→ False' && atCheck.edge.join() === "'C'>'D'", 'Event 7: the verdict tag and the check-no edge of that step', atCheck);
    if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, 'bfs-events-check-no.png') }); }

    // ---- switching keeps your place
    await page.click('#step-lines');
    u = await ui(page);
    check(u.lines === 'true' && u.k === evs.BFS[6].k && u.stepno === `${evs.BFS[6].k + 1} / 55`, 'events → lines: on the event\'s step, counter by lines', u);
    check(u.caption === evs.BFS[6].caption && u.quiet && u.scrubMax === '54', 'lines: the caption stays (quiet), scrubber spans the steps', u);
    await page.keyboard.press('ArrowRight');
    u = await ui(page);
    check(u.k === evs.BFS[6].k + 1 && u.caption === evs.BFS[6].caption, 'lines: → moves one line; the caption is still the latest event', u);
    await scrub(page, evs.BFS[7].k - 1);   // between events 7 and 8
    await page.click('#step-events');
    u = await ui(page);
    check(u.ev === 6 && u.k === evs.BFS[6].k && !u.quiet, 'lines → events: the latest event at or before the step', u);
    await page.click('#step-lines');
    await page.keyboard.press('Home');
    u = await ui(page);
    check(u.k === 0 && u.caption === null, 'lines: before the first event, no caption', u);
    await page.click('#step-events');
    check((await ui(page)).ev === 0, 'lines → events with no event yet: the first event', await ui(page));

    // ---- Play in events mode reaches the end event, waiting longer per event than per line
    await page.selectOption('#ctl-speed', 'fast');
    const t0 = Date.now();
    await page.click('#ctl-play');
    await page.waitForFunction(() => document.getElementById('ctl-play').textContent === 'Play', null, { timeout: 20000 });
    const played = Date.now() - t0;
    u = await ui(page);
    check(u.ev === 13 && u.kind === 'end' && u.stepno === 'Event 14 of 14 · line 13', 'Play: stops on the end event', u);
    check(played >= 13 * 30 * 2, `Play: waits longer per event than per line (${played} ms for 13 events)`, played);
    await page.selectOption('#ctl-speed', '1');

    // ---- D: the token travels event to event (BFS: the take of C still fades, per G4)
    await page.keyboard.press('Home');
    const bfsPaths = [];
    for (let i = 1; i < 6; i++) { await page.click('#ctl-fwd'); bfsPaths.push((await ui(page)).path); }
    check(bfsPaths[2] === 'edge:A>B' && bfsPaths[4] === 'fade', 'BFS events: take B travels A>B, take C fades', bfsPaths);

    await runCode(page, PROGS.DFS_REC);
    const paths = [];
    for (let i = 1; i < 14; i++) { await page.click('#ctl-fwd'); const x = await ui(page); paths.push(x.path); if (i === 4 && SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, 'dfs-rec-events-back.png') }); } }
    const want = ['edge:A>B', 'edge:B>D', 'edge:D>F', 'back:F>D', 'back:D>B', 'back:B>A', 'edge:A>C', null, 'edge:C>E', null, 'back:E>C', 'back:C>A', null];
    check(JSON.stringify(paths) === JSON.stringify(want), 'DFS_REC events: the token travels edge / back from event to event', paths);
    await scrub(page, 4);
    u = await ui(page);
    check(u.caption === 'Back in dfs(D) — dfs(F) finished.' && u.kind === 'back' && u.token === 'D', 'DFS_REC Event 5: "Back in dfs(D)", token on D', u);

    // ---- non-graph runs: no toggle, no caption, stepping by lines as before
    await runCode(page, 'nums = [3, 1, 4]\nfor i in range(len(nums)):\n    nums[i] += 1\nprint(nums)');
    u = await ui(page);
    check(!u.toggle && u.caption === null && /^1 \/ \d+$/.test(u.stepno), 'list program: no toggle, no caption, counter by lines', u);
    await page.click('#ctl-fwd');
    check((await ui(page)).stepno.startsWith('2 /'), 'list program: Step forward moves one line', (await ui(page)).stepno);
    check(await page.evaluate(() => (window.scratchRun.events || []).length === 0), 'list program: no events');
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nevents smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
