// Lessons/arena smoke test: a LeetCode-section problem says how it's judged (input in `case`, judged on what it
// prints), and a returned tuple is accepted where the expected output is a list.
// node tests/e2e/lessons.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

const TUPLE_SOLUTION = [
  'def two_sum(nums, target):',
  '    seen = {}',
  '    for i, x in enumerate(nums):',
  '        if target - x in seen:',
  '            return (seen[target - x], i)',
  '        seen[x] = i',
  '',
  'nums, target = case',
  'print(two_sum(nums, target))',
].join('\n');

(async () => {
  const { page, logs, close } = await openPage('/index.html');
  try {
    await page.waitForFunction(() => typeof window.goatShim === 'function', null, { timeout: 60000 });
    await page.click('#arena-open', { timeout: 120000 });
    await page.click('#arena-140', { timeout: 60000 });
    await page.waitForSelector('#arena-editor', { timeout: 60000 });

    // 1. the judging note is visible in the editor card and names `case` and print
    const note = page.locator('#judging-note');
    check(await note.isVisible(), 'arena 140: judging note visible', null);
    const text = (await note.textContent()) || '';
    console.log(`     note: ${text}`);
    check(/\bcase\b/.test(text) && /case = \[\[/.test(text), 'note shows the input as case with a value preview', text);
    check(text.includes('nums, target = case'), "note shows the fix's own unpacking line", text);
    check(/print/.test(text), 'note says the answer is printed', text);

    // 2. a tuple answer matches the expected list
    await page.fill('#arena-editor', TUPLE_SOLUTION);
    await page.click('#arena-run');
    await page.waitForSelector('#arena-verdict', { timeout: 120000 });
    const got = await page.textContent('#arena-got');
    const verdict = await page.textContent('#arena-verdict');
    check(/^\(\d+, \d+\)$/.test(got.trim()), 'the run printed a tuple', got);
    check(verdict.startsWith('Match'), 'printed tuple vs expected list: Match', verdict);
    await page.click('#arena-submit');
    await page.waitForSelector('#arena-hidden-summary', { timeout: 120000 });
    const summary = await page.textContent('#arena-hidden-summary');
    check(/^(\d+) of \1 hidden tests pass/.test(summary), 'hidden tests pass with the tuple answer', summary);

    // 3. an in-place problem uses its authored note
    await page.click('#arena-back');
    await page.click('#arena-150', { timeout: 60000 });
    await page.waitForSelector('#judging-note', { timeout: 60000 });
    const note150 = await page.textContent('#judging-note');
    check(note150.includes('print(nums)') && note150.includes('in place'), 'problem 150 shows its judging_note', note150);

    // 4. the lesson beats where code is written show it too (fix, cold write); a cold start opens without the async intro
    for (const [mode, beatFn, edId] of [['cold', 'beatFix', '#editor'], ['cold', 'beatWriteCold', '#cold-editor']]) {
      await page.evaluate(async ([m, fn]) => { await start('140', m, true); window[fn](); }, [mode, beatFn]);
      await page.waitForSelector(edId, { timeout: 60000 });
      const t = await page.textContent('#judging-note');
      check(/\bcase\b/.test(t) && /print/.test(t), `${beatFn}: judging note mentions case and print`, t);
    }
  } catch (e) {
    check(false, `no exception (${e.message})`, String(e.stack || e));
  } finally {
    const errs = logs.filter((l) => l.startsWith('PAGEERR'));
    check(errs.length === 0, 'no page errors', errs);
    await close();
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nlessons smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
