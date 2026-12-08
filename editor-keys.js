// Python-friendly keys for a code <textarea>, shared by the lessons/arena editors (app.js) and the Scratch Pad.
//   Tab          indent: spaces to the next multiple of 4, or every touched line by 4 when a selection spans lines
//   Shift+Tab    dedent the touched lines by up to 4 spaces (or one tab)
//   Enter        new line keeping the indent; one level more after a line ending in ':'
//   Backspace    in leading spaces, back to the previous multiple of 4
//   Esc          the next Tab / Shift+Tab moves focus as usual (no keyboard trap)
//   Ctrl/Cmd+Enter  opts.onRun(), when given
// Every edit goes through execCommand('insertText') so the browser's undo (Ctrl/Cmd+Z) keeps working.
(function () {
  const IND = 4;

  // Replace [a, b) with text as one undoable edit, then select [selA, selB].
  function edit(ta, a, b, text, selA, selB) {
    const before = ta.value;
    ta.focus();
    ta.setSelectionRange(a, b);
    let ok = false;
    try { ok = document.execCommand(text ? "insertText" : "delete", false, text); } catch { ok = false; }
    if (!ok && ta.value === before) {
      ta.setRangeText(text, a, b, "end");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (selA != null) ta.setSelectionRange(selA, selB == null ? selA : selB);
  }

  // The code part of a line: a trailing # comment (outside quotes) dropped, trailing spaces trimmed.
  function codePart(line) {
    let q = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
      if (c === "#") return line.slice(0, i).trimEnd();
      if (c === "'" || c === '"') q = c;
    }
    return line.trimEnd();
  }

  function indentLines(ta, dedent) {
    const val = ta.value, start = ta.selectionStart, end = ta.selectionEnd;
    const first = val.lastIndexOf("\n", start - 1) + 1;
    let last = val.indexOf("\n", end); if (last === -1) last = val.length;
    if (end > start && val[end - 1] === "\n") last = end - 1;   // a selection ending at a line start doesn't touch that line
    const lines = val.slice(first, last).split("\n");
    const cuts = lines.map((ln) => !dedent ? 0
      : ln.startsWith("\t") ? 1 : (ln.match(/^ {1,4}/) || [""])[0].length);
    if (dedent && cuts.every((c) => c === 0)) return;
    const done = lines.map((ln, i) => (dedent ? ln.slice(cuts[i]) : " ".repeat(IND) + ln)).join("\n");
    // where a position lands after the edit
    const map = (p) => {
      let off = first, shift = 0;
      for (let i = 0; i < lines.length; i++) {
        if (p <= off + lines[i].length) return p + shift + (dedent ? -Math.min(cuts[i], p - off) : IND);
        shift += dedent ? -cuts[i] : IND;
        off += lines[i].length + 1;
      }
      return p + shift;
    };
    edit(ta, first, last, done, map(start), map(end));
  }

  function attachPythonKeys(ta, opts = {}) {
    let escaped = false;   // Esc arms one Tab that moves focus
    ta.addEventListener("blur", () => { escaped = false; });
    ta.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { escaped = true; return; }
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;   // Esc, then Shift+Tab
      const wasEscaped = escaped;
      escaped = false;
      if (ta.readOnly || ta.disabled) return;
      const mod = e.ctrlKey || e.metaKey || e.altKey;
      const val = ta.value, start = ta.selectionStart, end = ta.selectionEnd;
      const lineStart = val.lastIndexOf("\n", start - 1) + 1;

      if (e.key === "Tab") {
        if (wasEscaped || mod) return;   // let focus move
        e.preventDefault();
        if (e.shiftKey || (start !== end && val.slice(start, end).includes("\n"))) return indentLines(ta, e.shiftKey);
        if (start !== end) return indentLines(ta, false);   // a selection inside one line: indent that line
        const n = IND - ((start - lineStart) % IND);
        return edit(ta, start, end, " ".repeat(n), start + n);
      }

      if (e.key === "Enter") {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && opts.onRun) { e.preventDefault(); opts.onRun(); return; }
        if (mod || e.shiftKey) return;
        e.preventDefault();
        const head = val.slice(lineStart, start);
        let indent = head.match(/^[ \t]*/)[0];
        if (codePart(head).endsWith(":")) indent += " ".repeat(IND);
        const text = "\n" + indent;
        return edit(ta, start, end, text, start + text.length);
      }

      if (e.key === "Backspace") {
        if (mod || e.shiftKey || start !== end || start === lineStart) return;
        const head = val.slice(lineStart, start);
        if (!/^ +$/.test(head)) return;
        e.preventDefault();
        const col = head.length, to = lineStart + (col % IND ? col - (col % IND) : col - IND);
        return edit(ta, to, start, "", to);
      }
    });
  }

  window.attachPythonKeys = attachPythonKeys;
})();
