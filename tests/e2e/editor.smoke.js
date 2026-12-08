// Code editor keys smoke test (editor-keys.js), on the Scratch Pad editor and the arena editor: Tab to the next
// multiple of 4, multi-line indent / dedent, Enter keeps (or adds) the indent, Backspace in the indent goes back one
// level, Ctrl+Z undoes each of those exactly, Esc then Tab leaves the editor, Ctrl+Enter runs in the Scratch Pad.
// node tests/e2e/editor.smoke.js   (exit code 1 on failure)
const { openPage } = require('./harness');

const failures = [];
function check(ok, what, got) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failures.push(what);
}

// fills the editor, puts the selection at [a, b] (b defaults to a; negative counts from the end)
async function setup(page, sel, text, a = text.length, b = a) {
  await page.fill(sel, text);
  await page.focus(sel);
  await page.evaluate(([s, a, b]) => { const t = document.querySelector(s); const n = t.value.length; t.setSelectionRange(a < 0 ? n + a : a, b < 0 ? n + b : b); }, [sel, a, b]);
}
const state = (page, sel) => page.evaluate((s) => { const t = document.querySelector(s); return { v: t.value, a: t.selectionStart, b: t.selectionEnd }; }, sel);
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

// presses key(s), checks the result, then Ctrl+Z and checks the text is back exactly
async function keyCase(page, sel, name, text, [a, b], keys, want) {
  await setup(page, sel, text, a, b);
  for (const k of [].concat(keys)) await page.keyboard.press(k);
  const got = await state(page, sel);
  check(same(got, want), `${name}`, got);
  await page.keyboard.press('Control+z');
  const back = await page.inputValue(sel);
  check(back === text, `${name}: Ctrl+Z restores the text`, back);
}

async function editorCases(page, sel, label) {
  const k = (name, ...rest) => keyCase(page, sel, `${label}: ${name}`, ...rest);
  check(await page.evaluate((s) => { const t = document.querySelector(s); const d = document.getElementById(t.getAttribute('aria-describedby'));
    return !!d && d.offsetParent !== null && /Tab indents · Esc then Tab to leave the editor/.test(d.textContent); }, sel),
  `${label}: the key hint shows under the editor`, null);

  await k('Tab at col 2 goes to col 4', '  y', [2, 2], 'Tab', { v: '    y', a: 4, b: 4 });
  await k('Tab at col 5 goes to col 8', 'x = 1', [5, 5], 'Tab', { v: 'x = 1   ', a: 8, b: 8 });
  await k('Tab at col 0 inserts 4', 'a', [0, 0], 'Tab', { v: '    a', a: 4, b: 4 });
  await k('Tab on a two-line selection indents both lines', 'a\nb\nc', [0, 3], 'Tab', { v: '    a\n    b\nc', a: 4, b: 11 });
  await k('a selection ending at a line start leaves that line', 'a\nb\nc', [0, 4], 'Tab', { v: '    a\n    b\nc', a: 4, b: 12 });
  await k('Shift+Tab dedents the touched lines', '    a\n      b\nc', [5, 13], 'Shift+Tab', { v: 'a\n  b\nc', a: 1, b: 5 });
  await k('Shift+Tab with no selection dedents the line', 'x\n        y', [10, 10], 'Shift+Tab', { v: 'x\n    y', a: 6, b: 6 });
  await k('Shift+Tab removes one tab char', '\tz', [2, 2], 'Shift+Tab', { v: 'z', a: 1, b: 1 });

  const loop = 'for i in range(3):';
  await k('Enter after a colon indents 4', loop, [loop.length, loop.length], 'Enter', { v: loop + '\n    ', a: 23, b: 23 });
  await k('Enter after a colon and a comment indents 4', 'if x:  # check', [14, 14], 'Enter', { v: 'if x:  # check\n    ', a: 19, b: 19 });
  const body = `${loop}\n    x = 1`;
  await k('Enter after "    x = 1" keeps 4', body, [body.length, body.length], 'Enter', { v: body + '\n    ', a: body.length + 5, b: body.length + 5 });
  await k('Enter on a whitespace-only line keeps its indent', '        ', [8, 8], 'Enter', { v: '        \n        ', a: 17, b: 17 });
  await k('Enter after "#:" in a string does not indent', "s = '#:'", [8, 8], 'Enter', { v: "s = '#:'\n", a: 9, b: 9 });

  await k('Backspace in the indent goes 8 -> 4', 'if a:\n        ', [14, 14], 'Backspace', { v: 'if a:\n    ', a: 10, b: 10 });
  await k('Backspace at col 6 goes to 4', '      q', [6, 6], 'Backspace', { v: '    q', a: 4, b: 4 });
  await k('Backspace after code deletes one char', '    ab', [6, 6], 'Backspace', { v: '    a', a: 5, b: 5 });

  // several edits then several undos come back step by step
  await setup(page, sel, loop);
  await page.keyboard.press('Enter');
  await page.keyboard.type('x = 1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  check((await page.inputValue(sel)) === `${loop}\n    x = 1\n`, `${label}: Enter, type, Enter, Backspace`, await page.inputValue(sel));
  await page.keyboard.press('Control+z');
  check((await page.inputValue(sel)) === `${loop}\n    x = 1\n    `, `${label}: first Ctrl+Z undoes the dedent`, await page.inputValue(sel));

  // keyboard trap: Tab stays, Esc then Tab leaves, Esc then Shift+Tab leaves backwards, the hatch is one-shot
  await setup(page, sel, '');
  await page.keyboard.press('Tab');
  check(await page.evaluate((s) => document.activeElement === document.querySelector(s), sel), `${label}: Tab keeps focus in the editor`, null);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  check(await page.evaluate((s) => document.activeElement !== document.querySelector(s), sel), `${label}: Esc then Tab moves focus out`, await page.evaluate(() => document.activeElement.id || document.activeElement.tagName));
  check((await page.inputValue(sel)) === '    ', `${label}: that Tab inserted nothing`, await page.inputValue(sel));
  await setup(page, sel, '');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Tab');
  check(await page.evaluate((s) => document.activeElement !== document.querySelector(s), sel), `${label}: Esc then Shift+Tab moves focus out`, null);
  await setup(page, sel, '');
  await page.keyboard.press('Escape');
  await page.keyboard.press('a');
  await page.keyboard.press('Tab');
  check((await state(page, sel)).v === 'a   ', `${label}: the Esc hatch is one-shot (a key in between re-arms Tab)`, await state(page, sel));
  await setup(page, sel, 'r');
  await page.evaluate((s) => { document.querySelector(s).readOnly = true; }, sel);
  await page.keyboard.press('Tab');
  check(await page.evaluate((s) => document.activeElement !== document.querySelector(s), sel), `${label}: a read-only editor doesn't trap Tab`, null);
  await page.evaluate((s) => { document.querySelector(s).readOnly = false; }, sel);
}

(async () => {
  // 1. the Scratch Pad editor
  {
    const { page, logs, close } = await openPage('/scratch.html');
    try {
      await editorCases(page, '#scratch-code', 'scratch');
      // Ctrl+Enter runs the code
      await setup(page, '#scratch-code', 'x = 41\nx += 1\nprint(x)');
      await page.keyboard.press('Control+Enter');
      await page.waitForFunction(() => /^Ran/.test(document.getElementById('scratch-status').textContent)
        && !document.getElementById('ctl-run').disabled, null, { timeout: 120000 });
      const st = await page.textContent('#scratch-status');
      check(/^Ran/.test(st), 'scratch: Ctrl+Enter runs the code', st);
      check(await page.isVisible('#scratch-keys') && await page.isEditable('#scratch-code'), 'scratch: the editor and its key hint stay during a run', null);
      check((await page.inputValue('#scratch-code')) === 'x = 41\nx += 1\nprint(x)', 'scratch: Ctrl+Enter added no newline', await page.inputValue('#scratch-code'));
    } catch (e) {
      check(false, `scratch: no exception (${e.message})`, String(e.stack || e));
    } finally {
      const errs = logs.filter((l) => l.startsWith('PAGEERR'));
      check(errs.length === 0, 'scratch: no page errors', errs);
      await close();
    }
  }
  // 2. the arena editor (app.js editor())
  {
    const { page, logs, close } = await openPage('/index.html');
    try {
      await page.waitForFunction(() => typeof window.goatShim === 'function', null, { timeout: 60000 });
      await page.click('#arena-open', { timeout: 120000 });
      await page.click('#arena-140', { timeout: 60000 });
      await page.waitForSelector('#arena-editor', { timeout: 60000 });
      await editorCases(page, '#arena-editor', 'arena');
      // the gutter follows the edits (it listens to input)
      await setup(page, '#arena-editor', 'for i in range(3):');
      await page.keyboard.press('Enter');
      const gutter = await page.evaluate(() => document.querySelector('#arena-editor').parentElement.querySelector('.gutter').textContent);
      check(gutter.trim().split('\n').filter(Boolean).length === 2, 'arena: the line-number gutter updates after Enter', gutter);
      await page.keyboard.press('Control+z');
      const gutter2 = await page.evaluate(() => document.querySelector('#arena-editor').parentElement.querySelector('.gutter').textContent);
      check(gutter2.trim() === '1', 'arena: and after Ctrl+Z', gutter2);
      // Ctrl+Enter does nothing special outside the Scratch Pad
      await setup(page, '#arena-editor', 'if x:');
      await page.keyboard.press('Control+Enter');
      check(!(await page.inputValue('#arena-editor')).includes('\n    '), 'arena: Ctrl+Enter does not auto-indent', await page.inputValue('#arena-editor'));
    } catch (e) {
      check(false, `arena: no exception (${e.message})`, String(e.stack || e));
    } finally {
      const errs = logs.filter((l) => l.startsWith('PAGEERR'));
      check(errs.length === 0, 'arena: no page errors', errs);
      await close();
    }
  }
  console.log(failures.length ? `\n${failures.length} check(s) failed` : '\neditor smoke: all checks passed');
  process.exit(failures.length ? 1 : 0);
})();
