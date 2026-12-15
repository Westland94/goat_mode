// Scratch Pad Auto smoke test: with no type button clicked, Run works out what to draw from the code and the trace —
// a dict of lists that the code loops over / looks up by key is a graph (whatever it is called), else the first list
// or string — and the stage header says what it showed and why. The one optional input box reads what is pasted
// (edges, a dict of lists, values, a word, several lines, or Python code) and says what it read, with a "Read as…"
// override. Also: pinning Graph draws a dict not named `graph`, and pinning then going back to Auto.
// node tests/e2e/autodetect.smoke.js   (exit code 1 on failure)
const path = require('path');
const { openPage } = require('./harness');
const SHOTS = process.env.SHOTS;   // a folder: saves auto-empty.png and auto-bfs-adj.png

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const DICT = "{'A': ['B', 'C'], 'B': ['D'], 'C': ['D', 'E'], 'D': ['F'], 'E': ['F'], 'F': []}";
const BFS = (G) => `from collections import deque
${G} = ${DICT}
seen = {'A'}
q = deque(['A'])
order = []
while q:
    node = q.popleft()
    order.append(node)
    for nxt in ${G}[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append(nxt)
print(order)`;
const DFS_REC = (G) => `${G} = ${DICT}
seen = set()
def dfs(node):
    seen.add(node)
    for nxt in ${G}[node]:
        if nxt not in seen:
            dfs(nxt)
dfs('A')
print(seen)`;
const TWO_POINTER = `nums = [1, 3, 4, 6, 9]
target = 10
lo, hi = 0, len(nums) - 1
while lo < hi:
    total = nums[lo] + nums[hi]
    if total == target:
        break
    if total < target:
        lo += 1
    else:
        hi -= 1
print(lo, hi)`;
const PALINDROME = `word = "racecar"
i, j = 0, len(word) - 1
ok = True
while i < j:
    if word[i] != word[j]:
        ok = False
    i += 1
    j -= 1
print(ok)`;
const NOTHING = `x = 2
y = x * 21
print(y)`;
// a dict of lists that is only printed, never looked up or looped over: not a graph
const DICT_ONLY = `groups = {'odd': [1, 3], 'even': [2]}
print(groups)`;

async function runCode(page, code) {
  if (code != null) await page.fill('#scratch-code', code);
  await page.click('#ctl-run');
  await page.waitForFunction(() => !document.getElementById('ctl-run').disabled
    && /^(Ran|Still|Stopped|The|Python|\w+Error|\w+ on line)/.test(document.getElementById('scratch-status').textContent), null, { timeout: 120000 });
  return page.textContent('#scratch-status');
}
const stage = (page) => page.evaluate(() => {
  const R = window.scratchRun, u = (r) => String(r).replace(/'/g, ''), e = (x) => x.split('>').map(u).join('>');
  const det = document.getElementById('scratch-detect');
  const last = R && R.graph ? R.graph.frames[R.graph.frames.length - 1] : null;
  return {
    hasGraph: !!(R && R.graph), list: R && R.list ? R.list.name : null,
    svg: !!document.querySelector('#scratch-graph.sp-graph-live'), cells: !!document.querySelector('#scratch-cells'),
    empty: !!document.getElementById('scratch-empty'),
    tree: last ? last.tree.map(e) : null,
    detect: det.hidden ? null : document.getElementById('scratch-detect-text').textContent,
    type: document.body.dataset.scratchType,
  };
});
// the graph device's structure (window.scratchRun.graph.name)
const graphName = (page) => page.evaluate(() => (window.scratchRun && window.scratchRun.graph ? window.scratchRun.graph.name : null));
const decisions = (page) => page.evaluate(() => {
  const R = window.scratchRun, u = (r) => (r == null ? '' : String(r).replace(/'/g, ''));
  return R.decisions.map((d, k) => d && d.test === 'nxt not in seen' ? `${u((R.steps[k].after || {}).nxt)} ${d.value ? 'T' : 'F'}` : null).filter(Boolean).join(', ');
});
const same = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...b].sort());

async function helper(page, text, { enter = true } = {}) {
  await page.fill('#scratch-code', '');
  await page.fill('#scratch-input', text);
  if (enter) await page.press('#scratch-input', 'Enter');
  return page.evaluate(() => ({
    code: document.getElementById('scratch-code').value,
    readas: document.getElementById('scratch-readas').hidden ? null : document.getElementById('scratch-readas-text').textContent,
    pick: document.getElementById('scratch-readas-pick').value,
    fix: document.getElementById('scratch-fixit').hidden ? null : document.getElementById('scratch-fixit').textContent,
    render: document.getElementById('scratch-render').textContent,
  }));
}
// a real paste: a ClipboardEvent carrying the text (the one-line input would drop newlines if typed)
const paste = (page, sel, text) => page.evaluate(([s, t]) => {
  const dt = new DataTransfer(); dt.setData('text/plain', t);
  const el = document.querySelector(s); el.focus();
  el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, [sel, text]);

(async () => {
  const { page, close, logs } = await openPage('/scratch.html');
  try {
    // ---- A: Auto is first and picked; the others stay as overrides; the group reads "Show as"
    const A = await page.evaluate(() => ({
      ids: [...document.querySelectorAll('#scratch-types [data-type]')].map((b) => b.id),
      checked: [...document.querySelectorAll('#scratch-types [aria-checked=true]')].map((b) => b.id),
      label: document.getElementById('scratch-types').getAttribute('aria-label'), type: document.body.dataset.scratchType,
      visibleBoxes: ['scratch-input', 'scratch-text'].filter((id) => !document.getElementById(id).hidden),
      inputLabel: document.getElementById('scratch-input-label').textContent, ph: document.getElementById('scratch-input').placeholder,
    }));
    check(A.ids.join() === 'type-auto,type-list,type-string,type-dict,type-graph,type-text', 'Auto is the first choice, List/String/Dict/Graph/Text keep their ids', A.ids);
    check(A.checked.join() === 'type-auto' && A.type === 'auto', 'Auto is picked by default', A);
    check(A.label === 'Show as', 'the choices are labelled "Show as"', A.label);
    check(A.visibleBoxes.join() === 'scratch-input' && A.inputLabel === 'Input (optional)', 'one visible input box, labelled "Input (optional)"', A);
    check(/3, 1, 4.*racecar.*A->B, B->C.*puzzle text/.test(A.ph), 'the placeholder shows examples of each kind', A.ph);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'auto-empty.png') });

    // ---- B1 + D: BFS on a dict named adj → the graph device on adj, the traversal facts hold, the header says why
    let st = await runCode(page, BFS('adj'));
    check(/^Ran/.test(st), 'BFS on adj runs', st);
    let s = await stage(page);
    check(s.hasGraph && s.svg && (await graphName(page)) === 'adj', 'Auto: BFS on adj draws adj with the graph device', { s, name: await graphName(page) });
    check(same(s.tree, ['A>B', 'A>C', 'B>D', 'C>E', 'D>F']), 'Auto: BFS on adj — tree edges A>B A>C B>D C>E D>F', s.tree);
    check((await decisions(page)) === 'B T, C T, D T, D F, E T, F T, F F', 'Auto: BFS on adj — `if nxt not in seen` went B T, C T, D T, D F, E T, F T, F F', await decisions(page));
    check(s.detect === 'Showing adj as a graph — your code loops over adj[node]', 'the header says "Showing adj as a graph — your code loops over adj[node]"', s.detect);
    check(!(await page.evaluate(() => (window.scratchRun.dictNames || []).includes('adj'))), 'adj is not drawn again by the dict device', null);
    if (SHOTS) {   // mid-walk: C is current, D is waiting
      await page.evaluate(() => { const r = document.getElementById('scratch-scrub'); r.value = '30'; r.dispatchEvent(new Event('input')); });
      await page.screenshot({ path: path.join(SHOTS, 'auto-bfs-adj.png') });
    }
    await page.click('#scratch-detect-change');
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'type-auto'), 'Change moves focus to the Show-as choices', await page.evaluate(() => document.activeElement && document.activeElement.id));
    for (const G of ['g', 'network']) {
      await runCode(page, BFS(G));
      check((await graphName(page)) === G && (await stage(page)).svg, `Auto: BFS on a dict named ${G} draws it as a graph`, await stage(page));
    }

    // recursive DFS on routes
    st = await runCode(page, DFS_REC('routes'));
    s = await stage(page);
    check(/^Ran/.test(st) && (await graphName(page)) === 'routes' && s.svg, 'Auto: recursive DFS on routes draws routes as a graph', { st, s });
    check(same(s.tree, ['A>B', 'B>D', 'D>F', 'A>C', 'C>E']), 'Auto: DFS on routes — tree edges A>B B>D D>F A>C C>E', s.tree);
    check((await decisions(page)) === 'B T, D T, F T, C T, D F, E T, F F', 'Auto: DFS on routes — the neighbour checks', await decisions(page));

    // ---- B2: a list program → the list device; a string program → the string cells
    await runCode(page, TWO_POINTER);
    s = await stage(page);
    check(!s.hasGraph && s.list === 'nums' && s.cells, 'Auto: a two-pointer list program shows nums in the list device', s);
    check(s.detect === 'Showing nums as a list — the first list your code sets up', 'the header says "Showing nums as a list"', s.detect);
    await runCode(page, PALINDROME);
    s = await stage(page);
    const kind = await page.evaluate(() => document.getElementById('scratch-cells') && window.scratchRun.list.frames[0].kind);
    check(!s.hasGraph && s.list === 'word' && kind === 'str', 'Auto: a string program shows word as a string', { s, kind });
    check(s.detect === 'Showing word as a string — the first string your code sets up', 'the header says "Showing word as a string"', s.detect);

    // ---- B3 + no structure: a dict only printed stays in the dict device; a plain program keeps the empty stage, no header
    await runCode(page, DICT_ONLY);
    s = await stage(page);
    check(!s.hasGraph && !s.detect && (await page.$('#scratch-dict')) !== null, 'Auto: a dict of lists that is never looked up stays in the dict device, no header', s);
    await runCode(page, NOTHING);
    s = await stage(page);
    check(!s.hasGraph && !s.list && s.empty && !s.detect, 'Auto: no structure → the empty stage, no header', s);

    // ---- C: the one input box
    let h = await helper(page, 'A->B, B->C, A-C');
    check(h.code === "graph = {'A': ['B', 'C'], 'B': ['C'], 'C': ['A']}\n" && h.readas === 'Read as: Graph — 3 nodes, 4 edges', 'edges → a graph definition, "Read as: Graph — 3 nodes, 4 edges"', h);
    h = await helper(page, "{'A': ['B'], 'B': []}");
    check(h.code === "graph = {'A': ['B'], 'B': []}\n" && h.readas === 'Read as: Graph — 2 nodes, 1 edge' && !h.fix, "a dict of lists → graph = {'A': ['B'], 'B': []} as typed", h);
    check(await page.$('#scratch-graph') !== null, 'the pasted dict is drawn as a graph', null);
    h = await helper(page, "{'A': [B]}");
    check(h.fix && /can't be drawn as a graph/.test(h.fix) && /needs quotes/.test(h.fix) && !/node name/.test(h.fix.replace('node name — like', '')) && h.code === '', 'a broken dict gets a friendly message, nothing inserted', h);
    h = await helper(page, '3, 1, 4');
    check(h.code === 'nums = [3, 1, 4]\n' && h.readas === 'Read as: List — 3 values', '3, 1, 4 → a list', h);
    h = await helper(page, '7');
    check(h.code === 'nums = [7]\n' && h.readas === 'Read as: List — 1 value', 'a single number → a list of one', h);
    h = await helper(page, 'racecar');
    check(h.code === 's = "racecar"\n' && h.readas === 'Read as: String — 7 characters', 'racecar → a string', h);
    // several lines pasted: the multi-line box takes over (still one box), read as text, setup skipping offered
    await page.fill('#scratch-code', '');
    await page.fill('#scratch-input', '');
    await paste(page, '#scratch-input', 'AAA = (BBB, CCC)\nBBB = (DDD, EEE)\nCCC = (ZZZ, GGG)\n');
    const T = await page.evaluate(() => ({ code: document.getElementById('scratch-code').value, readas: document.getElementById('scratch-readas-text').textContent,
      boxes: ['scratch-input', 'scratch-text'].filter((id) => !document.getElementById(id).hidden), rec: !document.getElementById('ctl-record-setup').parentElement.hidden }));
    check(T.code === 'text = """AAA = (BBB, CCC)\nBBB = (DDD, EEE)\nCCC = (ZZZ, GGG)"""\n' && T.readas === 'Read as: Text — 3 lines', 'several lines → a text definition, "Read as: Text — 3 lines"', T);
    check(T.boxes.join() === 'scratch-text' && T.rec, 'the multi-line box replaces the one-line box; "Record setup too" is offered', T);
    // text + code that parses it into an adjacency dict and walks it: the setup is skipped, the dict drawn as a graph
    const PARSE = `${T.code}adj = {}
for line in text.splitlines():
    a, rest = line.split(' = ')
    adj[a] = rest.strip('()').split(', ')
def walk(n, seen):
    seen.add(n)
    for m in adj.get(n, []):
        if m in adj and m not in seen:
            walk(m, seen)
walk('AAA', set())`;
    st = await runCode(page, PARSE);
    check(/^Ran/.test(st) && /ran unrecorded \(setup\)/.test(st), 'Auto + pasted text: the setup runs unrecorded, as in Text mode', st);
    check(!(await stage(page)).list, 'Auto + pasted text: text is not drawn as a string', await stage(page));
    await page.fill('#scratch-text', '');
    await page.dispatchEvent('#scratch-text', 'input');
    check(await page.evaluate(() => !document.getElementById('scratch-input').hidden && document.getElementById('scratch-text').hidden), 'emptying the multi-line box brings back the one-line box', null);

    // Python in the box: the hint and the button; Ctrl+Z in the code takes it out again
    await page.fill('#scratch-code', 'print(x)\n');
    await page.fill('#scratch-input', 'x = 5');
    await page.press('#scratch-input', 'Enter');
    const P = await page.evaluate(() => ({ fix: document.getElementById('scratch-fixit').hidden ? null : document.getElementById('scratch-fixit').textContent, btn: !!document.getElementById('scratch-put-code'), code: document.getElementById('scratch-code').value }));
    check(P.fix && P.fix.startsWith('That looks like Python — it goes in the code box.') && P.btn && P.code === 'print(x)\n', '"x = 5" → "That looks like Python — it goes in the code box." with a button, code untouched', P);
    await page.click('#scratch-put-code');
    const after = await page.inputValue('#scratch-code');
    check(after === 'x = 5\nprint(x)\n', '"Put it in the code" puts it at the top of the code', after);
    check(await page.evaluate(() => document.getElementById('scratch-fixit').hidden && document.getElementById('scratch-input').value === ''), 'the hint and the box clear', null);
    await page.focus('#scratch-code');
    await page.keyboard.press('Control+z');
    check((await page.inputValue('#scratch-code')) === 'print(x)\n', 'Ctrl+Z in the code removes it again', await page.inputValue('#scratch-code'));
    for (const py of ['def f(n):', 'import heapq', 'for i in range(3):', 'graph = {"A": ["B"]}']) {
      h = await helper(page, py);
      check(h.fix && h.fix.startsWith('That looks like Python') && h.code === '', `"${py}" → the Python hint`, h);
    }

    // Read as… override: 3-4 is read as an edge, can be read as a list; abc is a string, can be read as a graph
    h = await helper(page, '3-4');
    check(h.readas === 'Read as: Graph — 2 nodes, 2 edges' && h.pick === 'graph' && h.code === 'graph = {3: [4], 4: [3]}\n', '3-4 is read as a graph (an edge both ways)', h);
    await page.selectOption('#scratch-readas-pick', 'list');
    let o = await page.evaluate(() => ({ code: document.getElementById('scratch-code').value, readas: document.getElementById('scratch-readas-text').textContent }));
    check(o.code === "nums = ['3-4']\n" && o.readas === 'Read as: List — 1 value', 'Read as… a list switches it to a list', o);
    h = await helper(page, 'abc');
    check(h.readas === 'Read as: String — 3 characters' && h.code === 's = "abc"\n', 'abc is read as a string', h);
    await page.selectOption('#scratch-readas-pick', 'graph');
    o = await page.evaluate(() => ({ code: document.getElementById('scratch-code').value, readas: document.getElementById('scratch-readas-text').textContent }));
    check(o.code === "graph = {'abc': []}\n" && o.readas === 'Read as: Graph — 1 node, 0 edges', 'Read as… a graph makes it a one-node graph', o);
    await page.selectOption('#scratch-readas-pick', 'text');
    o = await page.evaluate(() => document.getElementById('scratch-code').value);
    check(o === 'text = """abc"""\n', 'Read as… text makes it text', o);
    h = await helper(page, 'hello world, 3');
    check(h.readas === 'Read as: List — 2 values', 'a new input is read afresh (the override does not stick)', h);
    await page.selectOption('#scratch-readas-pick', 'graph');
    o = await page.evaluate(() => document.getElementById('scratch-fixit').textContent);
    check(/can't be read as a graph/.test(o) && !/node name/.test(o), 'reading non-edges as a graph in Auto gets a plain message, not the node-name error', o);

    // ---- pinned Graph: a dict named adj is drawn; Python gets the hint; bad edges keep the node-name error; a dict paste works
    await page.click('#type-graph');
    st = await runCode(page, BFS('adj'));
    s = await stage(page);
    check(/^Ran/.test(st) && (await graphName(page)) === 'adj' && s.svg && !s.detect, 'pinned Graph: BFS on adj draws adj (no Auto header)', s);
    check(same(s.tree, ['A>B', 'A>C', 'B>D', 'C>E', 'D>F']), 'pinned Graph: BFS on adj — tree edges', s.tree);
    await runCode(page, DFS_REC('network'));
    check((await graphName(page)) === 'network', 'pinned Graph: DFS on network draws network', await graphName(page));
    h = await helper(page, 'x = 5');
    check(h.fix && h.fix.startsWith('That looks like Python') && !/node name/.test(h.fix), 'pinned Graph: Python text gets the Python hint, not the node-name error', h);
    h = await helper(page, 'A->B, 1x');
    check(h.fix && /isn't a node name/.test(h.fix), 'pinned Graph: bad edge text keeps the node-name error', h);
    h = await helper(page, "{'A': ['B', 'C'], 'B': []}");
    check(h.code === "graph = {'A': ['B', 'C'], 'B': []}\n" && !h.fix, 'pinned Graph: a dict of lists is read as the graph', h);
    // ... then back to Auto
    await page.click('#type-auto');
    const back = await page.evaluate(() => ({ type: document.body.dataset.scratchType, ph: document.getElementById('scratch-input').placeholder, help: document.getElementById('scratch-help').textContent, checked: document.getElementById('type-auto').getAttribute('aria-checked') }));
    check(back.type === 'auto' && back.checked === 'true' && /racecar/.test(back.ph) && /worked out from your code/.test(back.help), 'Auto unpins: its placeholder and help come back', back);
    await runCode(page, BFS('adj'));
    s = await stage(page);
    check(s.svg && /^Showing adj as a graph/.test(s.detect || ''), 'after Graph → Auto, BFS on adj is detected again', s);
    await page.click('#type-list');
    await runCode(page, BFS('adj'));
    s = await stage(page);
    check(!s.hasGraph && !s.detect, 'pinned List: no graph detection, no header', s);

    check(!logs.some((l) => l.startsWith('PAGEERR')), 'no page errors', logs.filter((l) => l.startsWith('PAGEERR')));
  } finally {
    await close();
  }
  if (failures.length) { console.log(`\n${failures.length} FAILED`); process.exit(1); }
  console.log('\nall autodetect checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
