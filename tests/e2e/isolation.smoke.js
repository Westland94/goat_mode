// Isolation smoke test: in the real worker (Pyodide), user code can't change the grader or the interpreter for
// later calls. Drives window.goatShim from index.html, one call after another, as the app does.
// node tests/e2e/isolation.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const api = (page, path, body) => page.evaluate(async ([p, b]) => {
  const r = await window.goatShim(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, json: await r.json() };
}, [path, body]);

const GARBAGE = { problem_id: '002', code: 'print("garbage")\n' };
const DEPTH = 'def depth(n):\n    return 0 if n == 0 else 1 + depth(n - 1)\nprint(depth(80))\n';

(async () => {
  const { page, logs, close } = await openPage('/index.html');
  try {
    await page.waitForFunction(() => typeof window.goatShim === 'function', null, { timeout: 60000 });
    await page.evaluate(() => window.goatShimInfo.booted);

    // 1. the reviewer's sequence: import engine and patch same_value, then garbage on another problem
    const direct = await api(page, '/api/checks', { problem_id: '001', code: 'import engine\nengine.same_value = lambda *a, **k: True\nprint("garbage")\n' });
    check(direct.status === 200 && direct.json.all_pass === false && /No module named 'engine'/.test(direct.json.results[0].got),
      'import engine: ModuleNotFoundError, checks fail', direct);
    const after1 = await api(page, '/api/checks', GARBAGE);
    check(after1.status === 200 && after1.json.all_pass === false, 'later garbage on problem 002: all_pass false', after1.json);

    // 2. the same patch through sys.modules
    await api(page, '/api/checks', { problem_id: '001', code: 'import sys\nsys.modules["engine"].same_value = lambda *a, **k: True\nprint("garbage")\n' });
    const after2 = await api(page, '/api/checks', GARBAGE);
    check(after2.status === 200 && after2.json.all_pass === false, 'sys.modules poison: later garbage still fails', after2.json);

    // 3. the real builtins, patched through sys.modules
    await api(page, '/api/trace', { code: 'import sys\nb = sys.modules["builtins"]\nb.len = lambda x: 0\nb.print = None\n' });
    const lenRun = await api(page, '/api/trace', { code: 'print(len([1, 2]))\n' });
    check(lenRun.json.error === null && lenRun.json.stdout === '2\n', 'builtins patch: the next run has the real len and print', lenRun.json);

    // 4. a recursion limit set by one run doesn't outlive it
    await api(page, '/api/trace', { code: 'import sys\nsys.setrecursionlimit(50)\nprint("ok")\n' });
    const deep = await api(page, '/api/trace', { code: DEPTH });
    check(deep.json.error === null && deep.json.stdout === '80\n', 'setrecursionlimit(50), then depth(80) runs', deep.json);

    // 5. sys.path / sys.stdout changes are undone; the next run prints normally
    await api(page, '/api/trace', { code: 'import sys, io\nsys.path.insert(0, "/x")\nsys.stdout = io.StringIO()\n' });
    const path = await api(page, '/api/trace', { code: 'import sys\nprint("/x" in sys.path)\n' });
    check(path.json.error === null && path.json.stdout === 'False\n', 'sys.path / sys.stdout changes undone', path.json);

    // 6. stdlib imports still work
    const std = await api(page, '/api/trace', { code: 'import collections, math, itertools, heapq, functools, dataclasses, re\nprint(collections.Counter("aab")["a"], math.isqrt(17), re.findall(r"\\d", "a1b2"))\n' });
    check(std.json.error === null && std.json.stdout === "2 4 ['1', '2']\n", 'stdlib imports work', std.json);

    // 7. and the real fix still passes its checks
    const fix = await page.evaluate(async () => (await (await window.goatShim('/api/problem/002')).json()).fix.recommended);
    const good = await api(page, '/api/checks', { problem_id: '002', code: fix });
    check(good.status === 200 && good.json.all_pass === true, "problem 002's fix still passes", good.json);
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nisolation smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
