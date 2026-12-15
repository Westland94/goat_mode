    // Scratch S3: static shell. The type picker marks one type active; the controls only log (S6/S7 wire them).
    // Scratch S4: List / String input — parse → validate (≤ 25) → render boxes / character cells immediately, and
    // put the definition line for that exact data into the editor (replacing only the old definition line; the rest
    // of the code is kept). Bad input gets a fix-it message; nothing is trimmed or coerced. Dict / Graph input comes later (S5+).
    (() => {
      const CAP = 25;
      const $ = (id) => document.getElementById(id);
      const types = [...document.querySelectorAll('#scratch-types [data-type]')];
      const PLACEHOLDER = { auto: '3, 1, 4  ·  racecar  ·  A->B, B->C  ·  or paste puzzle text', list: 'e.g. 3, 1, 4, 1, 5', string: 'e.g. racecar', dict: 'Dicts come from your code', graph: 'e.g. 1->2, 2->3, 3-4, 5', text: 'Paste your puzzle input here' };
      // Scratch S5: the graph format — from->to (one way), a-b (both ways) or a lone node, separated by commas. This line is the help.
      const HELP = { auto: 'Optional: paste an example input and it becomes a line at the top of your code. Commas make a list, one word a string, A->B edges or a dict of lists a graph, several lines puzzle text. Then Run — what to draw is worked out from your code.',
        list: 'List: values separated by commas — e.g. 3, 1, 4 or \'a\', \'b\' or True, None — or a Python list like [[1, 2], [3]]',
        string: 'String: just type the text — e.g. racecar',
        dict: 'Dict: no input to paste — dicts come from your code, and you\'ll see them when you run it.',
        graph: 'Graph: from->to (one way), a-b (both ways) or a lone node, separated by commas; nodes are numbers or names — e.g. 1->2, 2->3, 3-4, 5',
        text: 'Text: paste a puzzle input (many lines are fine) — it becomes text = """…""" at the top of your code. Parse it into a dict, Run, then pick that dict under "Draw as a graph".' };
      const TEXT_CAP = 200000;
      // a Python triple-quoted literal holding exactly t: backslashes doubled, any """ broken up, a trailing " escaped
      const tripleStr = (t) => '"""' + t.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"').replace(/"$/, '\\"') + '"""';
      const NODE_CAP = 14, NAME = /^[A-Za-z_][A-Za-z0-9_]*$/, INT_NODE = /^(0|[1-9][0-9]*)$/;
      const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
      // a Python int/float literal: 3, -2, 0.5, .5, 1e3, -2.5E-3. "007" stays a string (Python rejects it as a number).
      const NUMBER = /^-?(?:(?:0|[1-9][0-9]*)(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
      const pyStr = (t) => "'" + t.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
      const dqStr = (t) => '"' + t.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
      // Python's repr() of a str: single quotes unless the text has ' and no "; control characters escaped
      function pyRepr(t) {
        const q = t.includes("'") && !t.includes('"') ? '"' : "'";
        let out = q;
        for (const ch of t) {
          const c = ch.codePointAt(0);
          if (ch === '\\') out += '\\\\'; else if (ch === q) out += '\\' + q;
          else if (ch === '\n') out += '\\n'; else if (ch === '\r') out += '\\r'; else if (ch === '\t') out += '\\t';
          else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
          else out += ch;
        }
        return out + q;
      }
      const nodeRepr = (n) => (INT_NODE.test(n) ? n : pyRepr(n));   // a graph node: int nodes are ints in Python
      const LITERALS = { True: 'True', False: 'False', None: 'None' };
      // a quoted string at src[i] (' or ", Python escapes) → {value, end} or {error}
      function readQuoted(src, i) {
        const q = src[i]; let v = '';
        const ESC = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v' };
        for (let j = i + 1; j < src.length; j++) {
          const c = src[j];
          if (c === q) return { value: v, end: j + 1 };
          if (c !== '\\') { v += c; continue; }
          const e = src[++j];
          if (e === undefined) break;
          const hex = { x: 2, u: 4, U: 8 }[e];
          if (hex) {
            const h = src.substr(j + 1, hex);
            if (!new RegExp(`^[0-9a-fA-F]{${hex}}$`).test(h)) return { error: `\\${e} needs ${hex} hex digits after it.` };
            v += String.fromCodePoint(parseInt(h, 16)); j += hex;
          } else v += ESC[e] !== undefined ? ESC[e] : '\\' + e;   // an unknown escape keeps its backslash, as in Python
        }
        return { error: `The quote ${q} that starts ${src.slice(i, i + 12)}${src.length > i + 12 ? '…' : ''} is never closed — add the closing ${q}.` };
      }
      // A Python/JSON list literal → [{kind, text, py}] (py: the item's Python source), or {error}.
      // Ints, floats, strings, True/False/None (JSON's true/false/null too) and nested lists.
      function parseListLiteral(src) {
        let i = 0;
        const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
        const fail = (msg) => { throw new Error(msg); };
        const near = () => (i >= src.length ? 'the end' : `"${src.slice(i, i + 10)}"`);
        const unclosed = 'A [ is never closed — add the missing ] at the end.';
        function value() {
          ws();
          const c = src[i];
          if (c === '[') {
            i++; const items = []; ws();
            if (src[i] === ']') { i++; return { kind: 'list', items, text: '[]', py: '[]' }; }
            for (;;) {
              items.push(value()); ws();
              if (src[i] === ',') { i++; ws(); if (src[i] === ']') { i++; break; } continue; }   // a trailing comma is fine, as in Python
              if (src[i] === ']') { i++; break; }
              fail(src[i] === undefined ? unclosed : `Expected a comma or ] at ${near()}.`);
            }
            const py = `[${items.map((x) => x.py).join(', ')}]`;
            return { kind: 'list', items, text: py, py };
          }
          if (c === "'" || c === '"') {
            const s = readQuoted(src, i); if (s.error) fail(s.error);
            i = s.end; return { kind: 'str', text: s.value, py: pyRepr(s.value) };
          }
          const m = src.slice(i).match(/^[^\s,[\]]+/);
          if (!m) fail(c === undefined ? unclosed : `Expected a value at ${near()}.`);
          const tok = m[0]; i += tok.length;
          if (NUMBER.test(tok)) return { kind: 'num', text: tok, py: tok };
          const lit = LITERALS[tok] || { true: 'True', false: 'False', null: 'None' }[tok];
          if (lit) return { kind: 'lit', text: lit, py: lit };
          if (/^-?\.?[0-9]/.test(tok)) fail(`${tok} isn't a Python number — quote it ('${tok}') if you meant text.`);
          return fail(`${tok} isn't a value — put quotes around text, like '${tok}'.`);
        }
        try {
          const v = value(); ws();
          if (i < src.length) fail(`Unexpected ${near()} after the list's closing ] — put everything inside one [ ].`);
          return v.items;
        } catch (e) { return { error: e.message }; }
      }
      // Comma-separated input → items. An item that starts with a quote is a quoted string (commas inside it are
      // kept); True/False/None are Python's; numbers are numbers; anything else is text, kept exactly as typed.
      function parseCommaList(raw) {
        const items = []; let i = 0;
        const empty = () => ({ error: `Value ${items.length + 1} is empty — remove the extra comma.` });
        for (;;) {
          while (i < raw.length && /\s/.test(raw[i])) i++;
          if (raw[i] === "'" || raw[i] === '"') {
            const s = readQuoted(raw, i); if (s.error) return { error: s.error };
            i = s.end; while (i < raw.length && /\s/.test(raw[i])) i++;
            if (i < raw.length && raw[i] !== ',') return { error: `Value ${items.length + 1} has text after its closing quote — put a comma between values.` };
            items.push({ kind: 'str', text: s.value, py: pyRepr(s.value) });
          } else {
            let j = raw.indexOf(',', i); if (j === -1) j = raw.length;
            const t = raw.slice(i, j).trim(); i = j;
            if (t === '') return empty();
            items.push(NUMBER.test(t) ? { kind: 'num', text: t, py: t } : LITERALS[t] ? { kind: 'lit', text: t, py: t } : { kind: 'str', text: t, py: pyRepr(t) });
          }
          if (i >= raw.length) return items;
          i++;   // the comma
          if (!raw.slice(i).trim()) return empty();
        }
      }
      function parse(type, raw) {
        if (type === 'list') {
          if (!raw.trim()) return { error: 'Type at least one value, separated by commas — like 3, 1, 4.' };
          const t = raw.trim();
          if (t[0] !== '[' && t[t.length - 1] === ']') return { error: 'It ends with ] but doesn\'t start with [ — add the [ at the start, or remove the ].' };
          const items = t[0] === '[' ? parseListLiteral(t) : parseCommaList(raw);   // [ … ]: a Python list literal
          if (items.error) return { error: items.error };
          if (items.length > CAP) return { error: `That's ${items.length} values — the Scratch Pad shows up to ${CAP}. Remove ${items.length - CAP} and try again.` };
          return { type, name: 'nums', items, definition: `nums = [${items.map((x) => x.py).join(', ')}]` };
        }
        if (type === 'string') {
          if (raw === '') return { error: 'Type some text — like racecar.' };
          const chars = [...raw];
          if (chars.length > CAP) return { error: `That's ${chars.length} characters — the Scratch Pad shows up to ${CAP}. Remove ${chars.length - CAP} and try again.` };
          return { type, name: 's', items: chars.map((c) => ({ kind: 'char', text: c })), definition: `s = ${dqStr(raw)}` };
        }
        if (type === 'graph') {
          if (!raw.trim()) return { error: 'Type at least one edge — like 1->2 or depot->market.' };
          const parts = raw.split(',').map((t) => t.trim());
          const nodes = [], adj = {}, seen = new Map();
          const add = (n) => { if (!(n in adj)) { adj[n] = []; nodes.push(n); } };
          for (let k = 0; k < parts.length; k++) {
            const piece = parts[k];
            if (piece === '') return { error: `Item ${k + 1} is empty — remove the extra comma.` };
            // from->to (one way), a-b (both ways), or a lone node
            const m = piece.match(/^(.*?)\s*->\s*(.*)$/) || piece.match(/^(.*?)\s*-\s*(.*)$/);
            const ends = m ? [m[1].trim(), m[2].trim()] : [piece];
            for (const n of ends) if (!NAME.test(n) && !INT_NODE.test(n)) return { error: `"${n || '(blank)'}" in "${piece}" isn't a node name — use a number like 1, or letters, digits and _ starting with a letter.` };
            if (!m) { add(piece); continue; }
            const [from, to] = ends, both = !piece.includes('->') && from !== to;
            const pairs = both ? [[from, to], [to, from]] : [[from, to]];
            for (const [a, b] of pairs) {
              const e = `${a}->${b}`;
              if (seen.has(e)) return { error: `${e} is listed twice${seen.get(e) !== e || piece !== e ? ` (by "${seen.get(e)}" and "${piece}")` : ''} — keep one.` };
              seen.set(e, piece);
            }
            add(from); add(to);
            for (const [a, b] of pairs) adj[a].push(b);
          }
          if (nodes.length > NODE_CAP) return { error: `That's ${nodes.length} nodes — the Scratch Pad shows up to ${NODE_CAP}. Remove ${nodes.length - NODE_CAP} and try again.` };
          const edges = nodes.flatMap((n) => adj[n].map((t) => [n, t]));
          const def = `graph = {${nodes.map((n) => `${nodeRepr(n)}: [${adj[n].map(nodeRepr).join(', ')}]`).join(', ')}}`;
          return { type, name: 'graph', nodes, edges, definition: def };
        }
        if (type === 'text') {
          const t = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '');
          if (!t.trim()) return { error: 'Paste some text — like your puzzle input.' };
          if (t.length > TEXT_CAP) return { error: `That's ${t.length.toLocaleString()} characters — the Scratch Pad takes up to ${TEXT_CAP.toLocaleString()}. Trim it, or paste the example input instead.` };
          const lines = t.split('\n');
          return { type, name: 'text', lines, definition: `text = ${tripleStr(t)}` };
        }
        return { error: 'Dicts come from your code — there\'s no input to paste. Pick List, String, Graph or Text to paste an input.' };
      }
      // A graph typed as a Python dict of lists — {'A': ['B', 'C'], 'B': []} — kept exactly as typed: graph = <it>.
      // Keys and neighbours are quoted strings or whole numbers; a neighbour that isn't a key is still a node.
      const DICT_HELP = "Write each node's neighbours as a list — like {'A': ['B', 'C'], 'B': []}.";
      function parseGraphDict(raw) {
        const src = raw.replace(/\r\n?/g, '\n').trim();
        let i = 0;
        const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
        const fail = (msg) => { throw new Error(msg); };
        const near = () => (i >= src.length ? 'the end' : `"${src.slice(i, i + 10)}"`);
        const atom = (what) => {   // a node: 'quoted' / "quoted" / a whole number → {label, repr}
          ws();
          if (src[i] === "'" || src[i] === '"') { const q = readQuoted(src, i); if (q.error) fail(q.error); i = q.end; return { label: q.value, repr: pyRepr(q.value) }; }
          const m = src.slice(i).match(/^-?[0-9]+(?![\w.])/);
          if (m) { i += m[0].length; return { label: m[0], repr: String(Number(m[0])) }; }
          const w = src.slice(i).match(/^[^\s,:[\](){}]+/);
          return fail(w ? `${w[0]} needs quotes to be a ${what} — like '${w[0]}'.` : `Expected a ${what} at ${near()}. ${DICT_HELP}`);
        };
        try {
          ws(); if (src[i] !== '{') fail(DICT_HELP); i++;
          const nodes = [], reprs = [], adj = new Map(), labelOf = new Map(), keys = new Set();
          const add = (n) => { if (!adj.has(n.repr)) { adj.set(n.repr, []); labelOf.set(n.repr, n.label); reprs.push(n.repr); nodes.push(n.label); } };
          ws();
          while (src[i] !== '}') {
            if (i >= src.length) fail('The { is never closed — add the missing } at the end.');
            const k = atom('node name'); ws();
            if (keys.has(k.repr)) fail(`${k.repr} is a key twice — keep one.`);
            keys.add(k.repr); add(k);
            if (src[i] !== ':') fail(`Expected a : after ${k.repr}. ${DICT_HELP}`);
            i++; ws();
            const close = { '[': ']', '(': ')', '{': '}' }[src[i]];
            if (!close) fail(`${k.repr}'s neighbours should be a list in [ ]. ${DICT_HELP}`);
            i++; ws();
            const outs = [];
            while (src[i] !== close) {
              if (i >= src.length) fail(`${k.repr}'s list is never closed — add the missing ${close}.`);
              const n = atom('neighbour'); outs.push(n); ws();
              if (src[i] === ',') { i++; ws(); } else if (src[i] !== close) fail(`Expected a comma or ${close} at ${near()}.`);
            }
            i++; ws();
            for (const n of outs) { add(n); adj.get(k.repr).push(n.repr); }
            if (src[i] === ',') { i++; ws(); } else if (src[i] !== '}') fail(`Expected a comma or } at ${near()}.`);
          }
          i++; ws();
          if (i < src.length) fail(`Unexpected ${near()} after the dict's closing }.`);
          if (!keys.size) fail(`That dict is empty. ${DICT_HELP}`);
          if (nodes.length > NODE_CAP) fail(`That's ${nodes.length} nodes — the Scratch Pad shows up to ${NODE_CAP}. Remove ${nodes.length - NODE_CAP} and try again.`);
          const edges = reprs.flatMap((r) => adj.get(r).map((t) => [labelOf.get(r), labelOf.get(t)]));
          return { type: 'graph', name: 'graph', nodes, reprs, edges, definition: `graph = ${src}` };
        } catch (e) { return { error: /^That's \d/.test(e.message) ? e.message : `That looks like a dict, but it can't be drawn as a graph: ${e.message}` }; }
      }
      // Python code pasted in the input box: an assignment, def, import, a loop or if header, print(…). Several lines
      // count only with a def / class / import / loop header, so puzzle text like "AAA = (BBB, CCC)" stays text.
      const PY_ONE = /^\s*(?:def |class |import |from [\w.]+ import |(?:for|async for) .+ in .+:|while .+:|if .+:|elif .+:|else\s*:|return\b|print\(|[A-Za-z_][\w.]*(?:\[[^\]]*\])?(?:\s*,\s*[A-Za-z_]\w*)*\s*(?:[-+*/%&|^@]|\/\/|\*\*)?=(?!=))/;
      const PY_MANY = /^\s*(?:def \w+\s*\(|class \w+|import \w|from [\w.]+ import |for .+ in .+:\s*(?:#.*)?$|while .+:\s*(?:#.*)?$)/;
      function looksPython(raw) {
        const lines = raw.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
        if (!lines.length) return false;
        return lines.length === 1 ? PY_ONE.test(lines[0]) : lines.some((l) => PY_MANY.test(l));
      }
      // comma-separated edges (a->b, a-b) and lone nodes, every one a valid node name, at least one edge
      function edgeLike(t) {
        const parts = t.split(',').map((x) => x.trim());
        const node = (n) => NAME.test(n) || INT_NODE.test(n);
        let edge = false;
        for (const p of parts) {
          const m = p.match(/^(.*?)\s*->\s*(.*)$/) || p.match(/^(.*?)\s*-\s*(.*)$/);
          if (m) { if (!node(m[1].trim()) || !node(m[2].trim())) return false; edge = true; } else if (!node(p)) return false;
        }
        return edge;
      }
      // Auto: what the input box holds → 'python' | 'graph' | 'list' | 'string' | 'text', or null when it's empty
      function readAs(raw) {
        const t = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, ''), s = t.trim();
        if (!s) return null;
        if (looksPython(t)) return 'python';
        const many = t.includes('\n');
        if (s[0] === '{') return many && parseGraphDict(t).error ? 'text' : 'graph';
        if (many) return 'text';
        if (s[0] === '[') return 'list';
        if (edgeLike(s)) return 'graph';
        if (s.includes(',') || NUMBER.test(s)) return 'list';
        return 'string';
      }
      function readSummary(res) {   // "Graph — 4 nodes, 5 edges"
        const n = (k, w) => `${k.toLocaleString()} ${w}${k === 1 ? '' : 's'}`;
        if (res.type === 'graph') return `Graph — ${n(res.nodes.length, 'node')}, ${n(res.edges.length, 'edge')}`;
        if (res.type === 'list') return `List — ${n(res.items.length, 'value')}`;
        if (res.type === 'string') return `String — ${n(res.items.length, 'character')}`;
        return `Text — ${n(res.lines.length, 'line')}`;
      }
      // the kit-132 graph device's layout rule (stage.html makePlayer, no authored positions): first-seen order on a
      // circle, the first node at the top, clockwise; directed edges as lines with a head dot at the target end
      function renderGraph(res) {
        const NS = 'http://www.w3.org/2000/svg', W = 400, H = 340, CX = 200, CY = 160, RAD = 118, R = 18;
        const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'sp-graph'); svg.id = 'scratch-graph';
        const mk = (tag, attrs, parent = svg) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); parent.append(n); return n; };
        const pos = {};
        res.nodes.forEach((n, k) => { const a = -Math.PI / 2 + 2 * Math.PI * k / Math.max(1, res.nodes.length); pos[n] = [CX + RAD * Math.cos(a), CY + RAD * Math.sin(a)]; });
        const gE = mk('g', { class: 'sp-edges' }), gN = mk('g', { class: 'sp-nodes' });
        for (const [a, b] of res.edges) {
          const [x1, y1] = pos[a], [x2, y2] = pos[b];
          if (a === b) { mk('circle', { cx: x1, cy: y1 - R - 8, r: 9, class: 'sp-edge sp-loop', 'data-edge': `${a}->${b}` }, gE); continue; }
          const d = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / d, uy = (y2 - y1) / d;
          mk('line', { x1: x1 + ux * (R + 3), y1: y1 + uy * (R + 3), x2: x2 - ux * (R + 3), y2: y2 - uy * (R + 3), class: 'sp-edge', 'data-edge': `${a}->${b}` }, gE);
          mk('circle', { cx: x2 - ux * (R + 7), cy: y2 - uy * (R + 7), r: 4, class: 'sp-head' }, gE);
        }
        for (const n of res.nodes) {
          const [x, y] = pos[n]; const g = mk('g', { class: 'sp-node', 'data-node': n }, gN);
          mk('circle', { cx: x, cy: y, r: R }, g);
          const t = mk('text', { x, y: y + R + 14, 'text-anchor': 'middle' }, g); t.textContent = n;
        }
        return svg;
      }
      let lastShown = null;   // S7: the last structure the stage showed (Stop puts it back)
      function render(res) {   // draws the stage only; the editor is changed by putDefinition
        if (!res.error) lastShown = res;
        const box = $('scratch-render'), fix = $('scratch-fixit');
        box.replaceChildren();
        if (res.error) { fix.textContent = res.error; fix.hidden = false; return; }   // render nothing on bad input
        fix.hidden = true; fix.textContent = '';
        if (res.type === 'text') {
          const pre = el('pre', 'sp-textprev', res.lines.slice(0, 6).join('\n') + (res.lines.length > 6 ? '\n…' : '')); pre.id = 'scratch-textprev';
          box.append(el('p', 'muted', `${res.name} — ${res.lines.length} line${res.lines.length === 1 ? '' : 's'}`), pre);
          return;
        }
        if (res.type === 'graph') {
          box.append(el('p', 'muted', `${res.name} — ${res.nodes.length} node${res.nodes.length === 1 ? '' : 's'}, ${res.edges.length} edge${res.edges.length === 1 ? '' : 's'}`), renderGraph(res));
          return;
        }
        const row = el('div', 'sp-cells'); row.id = 'scratch-cells'; row.dataset.kind = res.type;
        res.items.forEach((x, i) => {
          const cell = el('div', 'sp-cell'); cell.dataset.index = i;
          cell.append(el('div', 'sp-val', x.py ?? x.text), el('div', 'sp-idx', String(i)));   // strings quoted, numbers and True/None bare
          row.append(cell);
        });
        box.append(el('p', 'muted', `${res.name} — ${res.items.length} ${res.type === 'string' ? 'character' : 'value'}${res.items.length === 1 ? '' : 's'}`), row);
      }
      // The editor gets the definition without losing the user's code. An empty editor, or one holding only the line
      // this page put there last, is replaced. Otherwise the first top-level `name = …` line (through its closing
      // bracket, if the literal spans lines) is replaced, or the definition goes in as a new first line. The edit goes
      // through execCommand('insertText') so Ctrl+Z in the editor undoes it (setRangeText if that's unavailable).
      let lastInserted = null;
      function bracketDepth(line) {   // open minus closed brackets on a line, outside strings and comments
        let d = 0, q = null;
        for (let i = 0; i < line.length; i++) {
          const c = line[i];
          if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
          if (c === '#') break;
          if (c === "'" || c === '"') q = c; else if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) d--;
        }
        return d;
      }
      // `name = """…` (or '''): the line where that literal closes, if it opens on line k and closes later; else null
      function tripleEnd(lines, k) {
        const m = lines[k].match(/=\s*[rbuRBU]{0,2}("""|''')/); if (!m) return null;
        const q = m[1], rest = lines[k].slice(m.index + m[0].length);
        if (rest.includes(q)) return null;   // opens and closes on the same line
        for (let j = k + 1; j < lines.length; j++) if (lines[j].includes(q)) return j;
        return null;
      }
      function editCode(a, b, text) {
        const ta = $('scratch-code'), back = document.activeElement;
        ta.focus({ preventScroll: true }); ta.setSelectionRange(a, b);
        let ok = false;
        try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
        if (!ok || ta.value.slice(a, a + text.length) !== text) ta.setRangeText(text, a, b, 'end');
        if (back && back !== ta && typeof back.focus === 'function') back.focus({ preventScroll: true });
      }
      function putDefinition(res) {
        const code = $('scratch-code').value, def = res.definition, lines = code.split('\n');
        let a = 0, b = 0, text = def + '\n', msg;
        if (!code.trim() || code.trim() === lastInserted) { b = code.length; msg = `Updated line 1: ${def}`; }
        else {
          const re = new RegExp(`^${res.name}\\s*=(?!=)`), k = lines.findIndex((ln) => re.test(ln));
          if (k === -1) msg = `Added line 1: ${def}`;
          else {
            let end = k, depth = bracketDepth(lines[k]);
            while (depth > 0 && end + 1 < lines.length) depth += bracketDepth(lines[++end]);
            if (depth > 0) end = k;   // never closes: just the one line
            const tq = tripleEnd(lines, k); if (tq !== null) end = tq;   // a """…""" literal over several lines
            a = k ? lines.slice(0, k).join('\n').length + 1 : 0;
            b = a + lines.slice(k, end + 1).join('\n').length;
            text = def; msg = `Updated line ${k + 1}: ${def}`;
          }
        }
        if (code.slice(a, b) !== text) editCode(a, b, text);
        lastInserted = def;
        return msg;
      }
      // 'auto' (the default: Run works out what to draw) or the type the learner pinned
      const current = () => document.body.dataset.scratchType || 'auto';
      // the one visible box: the one-line input, or the multi-line box (Text, or Auto once several lines are pasted)
      const textBox = () => current() === 'text' || (current() === 'auto' && !$('scratch-text').hidden);
      const inputText = () => (textBox() ? $('scratch-text').value : $('scratch-input').value);
      // Auto: several lines pasted into the one-line input move to the multi-line box (still the only box shown)
      function toTextBox(t) {
        $('scratch-text').value = t; $('scratch-input').value = '';
        $('scratch-input').hidden = true; $('scratch-text').hidden = false; $('scratch-text').focus({ preventScroll: true });
      }
      function toLineBox() {
        $('scratch-text').value = ''; $('scratch-text').hidden = true; $('scratch-input').hidden = false;
      }
      let readOverride = null;   // Auto: the "Read as…" pick, until the box changes
      const recordSetupShown = () => current() === 'text' || (current() === 'auto' && !!lastShown && lastShown.type === 'text');
      // Python in the input box: say where it goes, with a button that moves it to the top of the code (undoable)
      function pythonHint(raw) {
        const fx = $('scratch-fixit'), b = el('button', 'btn ghost', 'Put it in the code');
        b.type = 'button'; b.id = 'scratch-put-code';
        b.addEventListener('click', () => {
          const t = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
          editCode(0, 0, t + '\n');
          $('scratch-input').value = ''; if (current() === 'auto') toLineBox();
          fx.hidden = true; fx.replaceChildren(); $('scratch-readas').hidden = true;
          status(`Added ${t.includes('\n') ? 'it' : t.trim()} at the top of your code (Ctrl+Z in the code undoes it).`);
        });
        fx.replaceChildren(el('span', null, 'That looks like Python — it goes in the code box.'), b); fx.hidden = false;
      }
      function goAuto() {
        const raw = inputText(), found = readAs(raw), kind = found && found !== 'python' && readOverride ? readOverride : found;
        $('scratch-readas').hidden = true;
        if (!kind) { const fx = $('scratch-fixit'); fx.textContent = 'Type or paste an input — or leave this box empty and just Run your code.'; fx.hidden = false; return; }
        if (kind === 'python') { pythonHint(raw); return; }
        let res = kind === 'graph' && raw.trim()[0] === '{' ? parseGraphDict(raw) : parse(kind, raw);
        if (res.error && kind === 'graph' && / isn't a node name/.test(res.error)) res = { error: "This can't be read as a graph. Write edges like A->B, B->C (A-B goes both ways), or a dict like {'A': ['B'], 'B': []}." };
        if (!res.error && window.scratchRun) clearRunView();
        render(res);
        $('scratch-readas-text').textContent = res.error ? `Read as: ${{ graph: 'Graph', list: 'List', string: 'String', text: 'Text' }[kind]}` : `Read as: ${readSummary(res)}`;
        $('scratch-readas-pick').value = kind; $('scratch-readas').hidden = false;
        if (!res.error) status(putDefinition(res));
        $('ctl-record-setup').parentElement.hidden = !recordSetupShown();
      }
      const go = () => {
        if (current() === 'auto') { goAuto(); return; }
        const raw = inputText();
        // pinned Graph: Python code gets the hint, and a dict of lists is read as one (never "isn't a node name")
        if (current() === 'graph' && looksPython(raw)) { pythonHint(raw); return; }
        const res = current() === 'graph' && raw.trim()[0] === '{' ? parseGraphDict(raw) : parse(current(), raw);
        if (!res.error && window.scratchRun) clearRunView();   // a new structure: the run's stage would no longer match it
        render(res);
        if (!res.error) status(putDefinition(res));
      };
      $('scratch-readas-pick').addEventListener('change', () => { readOverride = $('scratch-readas-pick').value; go(); });
      for (const id of ['scratch-input', 'scratch-text']) $(id).addEventListener('input', () => { readOverride = null; });
      $('scratch-text').addEventListener('input', () => { if (current() === 'auto' && !$('scratch-text').value) { toLineBox(); $('scratch-input').focus(); } });
      $('scratch-parse').addEventListener('click', go);
      $('scratch-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      $('scratch-input').addEventListener('paste', (e) => {
        const t = e.clipboardData ? e.clipboardData.getData('text') : '';
        if (current() === 'auto' && /[\r\n]/.test(t.replace(/[\r\n]+$/, ''))) { e.preventDefault(); readOverride = null; toTextBox(t); go(); return; }
        setTimeout(go, 0);
      });
      $('scratch-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } });
      $('scratch-text').addEventListener('paste', () => setTimeout(go, 0));
      // Load file… / drop a file on the box: its text goes in the box and through the same parse (TEXT_CAP applies)
      async function loadFile(file) {
        if (!file) return;
        if (file.size > TEXT_CAP * 4) { const fx = $('scratch-fixit'); fx.textContent = `${file.name} is ${Math.round(file.size / 1024).toLocaleString()} KB — the Scratch Pad takes up to ${TEXT_CAP.toLocaleString()} characters.`; fx.hidden = false; return; }
        const t = await file.text();
        if (current() === 'auto') { readOverride = null; toTextBox(t); } else $('scratch-text').value = t;
        go();
        status(`Loaded ${file.name} (${$('scratch-text').value.replace(/\r?\n$/, '').split('\n').length.toLocaleString()} lines).`);
      }
      $('scratch-load').addEventListener('click', () => $('scratch-file').click());
      $('scratch-file').addEventListener('change', () => { const f = $('scratch-file').files[0]; $('scratch-file').value = ''; loadFile(f); });
      $('scratch-text').addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); $('scratch-text').classList.add('drop'); } });
      $('scratch-text').addEventListener('dragleave', () => $('scratch-text').classList.remove('drop'));
      $('scratch-text').addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files[0]; $('scratch-text').classList.remove('drop'); if (f) { e.preventDefault(); loadFile(f); } });
      // Tab / Enter / Backspace indent like a Python editor, undoably; Esc then Tab leaves; Ctrl/Cmd+Enter runs (editor-keys.js)
      attachPythonKeys($('scratch-code'), { onRun: () => $('ctl-run').click() });
      const reset = (type) => { lastShown = null; readOverride = null; $('scratch-input').value = ''; $('scratch-text').value = ''; $('scratch-input').placeholder = PLACEHOLDER[type];
        $('scratch-input').hidden = type === 'text'; $('scratch-text').hidden = type !== 'text'; $('scratch-load').hidden = type !== 'text' && type !== 'auto';
        $('ctl-record-setup').parentElement.hidden = type !== 'text';   // skip_setup is the Text type's (a big pasted input), and Auto's once text is pasted
        $('scratch-fixit').hidden = true; $('scratch-readas').hidden = true; $('scratch-help').textContent = HELP[type];
        $('scratch-render').replaceChildren(Object.assign(el('p', 'muted', 'Your structure will appear here.'), { id: 'scratch-empty' })); };
      for (const b of types) b.addEventListener('click', () => {
        for (const o of types) { o.className = o === b ? 'btn' : 'btn ghost'; o.setAttribute('aria-checked', String(o === b)); }
        document.body.dataset.scratchType = b.dataset.type; reset(b.dataset.type);
      });
      document.body.dataset.scratchType = 'auto';
      // ---- Scratch S6: Run. The editor's code (whatever it holds — the S4/S5 pre-fill defines the input) goes to
      // the in-browser worker's tracer via the shim, route api/scratch-trace (1,000-step cap; routes.py). The stream
      // is kept on the page (window.scratchRun) for S7's playback; Run ends showing step 0. The shim is imported on
      // first Run (as stage.html does), so Python only boots when asked. The Mac app build has no shim/worker
      // (that import 404s): Run says so instead of using the server's 2,000-step lesson tracer.
      const STEP_CAP = 1000;
      const MAX_CAP = 10000;   // "Run with 10,000 steps" (routes.py clamps max_steps to 1..10,000)
      const runAgain = (opts) => run(opts);   // drawStack's `run` is the stored run, not this function
      window.scratchRun = null;
      const status = (t) => { $('scratch-status').textContent = t; };
      async function shim() {
        if (typeof window.goatShim !== 'function') await import('./shim/goat-shim.mjs');
        return window.goatShim;
      }
      // ---- Scratch S7: playback over the stored stream (never re-runs). One index, window.scratchRun.current,
      // drives everything: the code's highlighted line, the variables panel, the scrubber and the step label.
      // The display at step k is the state AFTER line k ran (S2's rule), with line k highlighted. A line that calls
      // a function is two steps: the call step (`calls`: the state as the call starts), the function's own steps,
      // then the resume step (`resume`) once the line completes — every step's state is its own frame's.
      // Play speed (the select next to Play), remembered in localStorage: 1× = 450 ms a step, Fast ≈ 30 ms.
      const PACE_MS = 450, FAST_MS = 30, SPEED_KEY = 'goat-scratch-speed';
      const SPEEDS = { '0.5': PACE_MS * 2, '1': PACE_MS, '2': PACE_MS / 2, '4': PACE_MS / 4, fast: FAST_MS };
      let timer = null, runToken = 0, inFlight = 0;   // inFlight: scratch-trace calls not yet answered (Stop's restart)
      const speedSel = $('ctl-speed');
      try { const saved = localStorage.getItem(SPEED_KEY); if (saved in SPEEDS) speedSel.value = saved; } catch { /* storage blocked */ }
      const stepMs = () => SPEEDS[speedSel.value] || PACE_MS;
      // Record setup too (off by default, remembered): off asks the worker to skip_setup — the lines before the first
      // call into your own functions (reading a big input) run unrecorded, so the steps start where your logic does
      const REC_KEY = 'goat-scratch-record-setup', recBox = $('ctl-record-setup');
      try { recBox.checked = localStorage.getItem(REC_KEY) === '1'; } catch { /* storage blocked */ }
      recBox.addEventListener('change', () => { try { localStorage.setItem(REC_KEY, recBox.checked ? '1' : '0'); } catch { /* storage blocked */ } });
      // The code box is always the editor (never swapped for a read-only copy, so undo history survives). A backdrop
      // behind the transparent textarea holds the same lines with the same font, padding and wrapping; the current
      // line is painted there (cur / stop). The gutter's numbers take each line's wrapped height from the backdrop.
      // Editing after a run keeps the run (stage, variables, stepping) but marks it stale until the next Run.
      const ta = $('scratch-code'), backdrop = $('scratch-backdrop'), gutter = $('scratch-gutter');
      let mark = null;   // {line, kind: 'cur' | 'stop', verdict: true | false | null} — the highlighted line of the loaded run
      function syncCode() {
        const lines = ta.value.split('\n');
        backdrop.style.width = ta.clientWidth + 'px'; backdrop.style.height = ta.clientHeight + 'px';
        for (const t of backdrop.querySelectorAll('.sp-verdict')) t.remove();
        if (backdrop.children.length !== lines.length || [...backdrop.children].some((d, k) => d.textContent !== (lines[k] || ' '))) {
          backdrop.replaceChildren(...lines.map((t, k) => { const d = el('div', 'sp-bline', t || ' '); d.dataset.line = k + 1; return d; }));
        }
        const rows = [...backdrop.children];
        gutter.replaceChildren(...rows.map((d, k) => { const n = el('div', 'sp-gl', String(k + 1)); n.style.height = d.getBoundingClientRect().height + 'px'; return n; }));
        for (const [box, cls] of [[backdrop, 'sp-bline'], [gutter, 'sp-gl']]) {
          [...box.children].forEach((d, k) => { d.className = mark && mark.line === k + 1 ? `${cls} ${mark.kind}` : cls; });
        }
        backdrop.dataset.current = mark ? mark.line : '';
        // which way the check on this line went: a tag after the line's text, out of the text's flow (absolute at its
        // static position), so the backdrop's lines keep the textarea's wrapping and heights
        const row = mark && mark.verdict != null && rows[mark.line - 1];
        if (row) { const t = el('span', `sp-verdict ${mark.verdict ? 'yes' : 'no'}`, mark.verdict ? '→ True' : '→ False'); t.dataset.verdict = String(mark.verdict); row.append(t); }
        backdrop.scrollTop = ta.scrollTop; gutter.scrollTop = ta.scrollTop;
      }
      function markLine(line, kind, verdict = null) {   // highlight a run's line, scrolling only the code box (never the page)
        mark = line ? { line, kind, verdict } : null; syncCode();
        const d = line && backdrop.querySelector(`[data-line="${line}"]`); if (!d) return;
        const top = d.offsetTop, h = ta.clientHeight;
        if (top < ta.scrollTop || top + d.offsetHeight > ta.scrollTop + h) { ta.scrollTop = Math.max(0, top - h / 3); syncCode(); }
      }
      function markStale() {
        const run = window.scratchRun, stale = !!run && ta.value !== run.code;
        $('scratch-codebox').classList.toggle('stale', stale); $('scratch-stale').hidden = !stale;
      }
      ta.addEventListener('input', () => { syncCode(); markStale(); });
      ta.addEventListener('scroll', () => { backdrop.scrollTop = ta.scrollTop; gutter.scrollTop = ta.scrollTop; });
      if (typeof ResizeObserver === 'function') new ResizeObserver(() => syncCode()).observe(ta);
      syncCode();
      // Task 129's rule — never a memory address. The tracer's show() strips it when a whole repr is <...>; an object
      // NESTED in a container (a list of Node objects) still carries " at 0x…" inside, so the panel strips it too.
      const noAddress = (t) => String(t).replace(/ at 0x[0-9a-fA-F]+/g, '');
      // ---- Scratch S9: the list device. The stage shows the structure variable (the pasted list's name, `nums`) as
      // boxes at the current step, from the stored stream only. Frames are precomputed once per Run:
      //   values  — the list's top-level element reprs in steps[k].after (addresses stripped, S8 rule)
      //   writes  — same length, element changed (index write, swap, in-place sort) → highlighted for that step
      //   added   — new boxes (append / insert)      removed — boxes gone this step (pop / remove), shown fading out
      //   reads   — `name[expr]` read on line k, expr evaluated on steps[k].before (ints, names, + / -, len(name))
      // Event cap 400 (SCRATCHPAD-PLAN): events are counted along the stream; past the cap, values keep updating
      // with no highlight/animation classes.
      const EVENT_CAP = 400;
      // sp18: a Python str repr → its characters (each shown as itself; control characters as their escape), or null.
      function strChars(repr) {
        if (typeof repr !== 'string' || repr.length < 2) return null;
        const q = repr[0]; if ((q !== "'" && q !== '"') || repr[repr.length - 1] !== q) return null;
        const body = repr.slice(1, -1), out = [];
        const SIMPLE = { n: '\\n', t: '\\t', r: '\\r', '\\': '\\', "'": "'", '"': '"', '0': '\\0' };
        for (let i = 0; i < body.length; i++) {
          const c = body[i];
          if (c !== '\\') { const cp = body.codePointAt(i); out.push(String.fromCodePoint(cp)); if (cp > 0xffff) i++; continue; }
          const e = body[++i];
          if (e === 'x') { out.push(String.fromCodePoint(parseInt(body.substr(i + 1, 2), 16))); i += 2; }
          else if (e === 'u') { out.push(String.fromCodePoint(parseInt(body.substr(i + 1, 4), 16))); i += 4; }
          else if (e === 'U') { out.push(String.fromCodePoint(parseInt(body.substr(i + 1, 8), 16))); i += 8; }
          else out.push(SIMPLE[e] !== undefined ? SIMPLE[e] : '\\' + e);
        }
        return out;
      }
      // sp18: the stage's sequence — a list's, tuple's or deque's top-level items, or a string's characters
      const seqItems = (repr) => { const p = seqParse(repr); return p ? p.items : null; };
      // a sequence repr → {kind: 'list' | 'tuple' | 'deque' | 'str', items, maxlen?}; null otherwise
      function seqParse(repr) {
        if (typeof repr !== 'string') return null;
        const t = repr.trim(), list = topItems(t);
        if (list) return { kind: 'list', items: list };
        const tup = tupleItems(t); if (tup) return { kind: 'tuple', items: tup };
        const m = t.match(/^deque\((\[[\s\S]*\])(?:, maxlen=(\d+))?\)$/), dq = m && topItems(m[1]);
        if (dq) return { kind: 'deque', items: dq, ...(m[2] ? { maxlen: Number(m[2]) } : {}) };
        const s = strChars(repr); return s ? { kind: 'str', items: s } : null;
      }
      function tupleItems(t) {   // "(1, 2)" / "(1,)" / "()" → items; null if not a tuple repr (a tuple repr always has a comma)
        if (t[0] !== '(' || t[t.length - 1] !== ')') return null;
        const body = t.slice(1, -1); if (!body.trim()) return [];
        const parts = splitTop(body, ','); if (parts.length < 2) return null;
        if (!parts[parts.length - 1].trim()) parts.pop();
        return parts.map((x) => noAddress(x.trim()));
      }
      // a list of lists → its rows' items (rows may differ in length); null otherwise — a list of scalars stays a list
      function gridRows(repr) {
        const items = topItems(repr); if (!items || !items.length) return null;
        const rows = items.map(topItems); return rows.every(Boolean) ? rows : null;
      }
      function topItems(repr) {   // "[1, 'a,b', [2, 3]]" → ["1", "'a,b'", "[2, 3]"]; null if not a list repr
        if (typeof repr !== 'string') return null;
        const t = repr.trim(); if (t[0] !== '[' || t[t.length - 1] !== ']') return null;
        const body = t.slice(1, -1); if (!body.trim()) return [];
        const out = []; let depth = 0, q = null, start = 0;
        for (let i = 0; i < body.length; i++) {
          const c = body[i];
          if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
          if (c === "'" || c === '"') q = c;
          else if ('([{<'.includes(c)) depth++;
          else if (')]}>'.includes(c)) depth--;
          else if (c === ',' && depth === 0) { out.push(body.slice(start, i).trim()); start = i + 1; }
        }
        out.push(body.slice(start).trim());
        return out.map(noAddress);
      }
      function evalIndex(expr, vars, name, len, raw = false) {   // small, honest: ints, names, len(name), + and -; else null (sp25: raw → the integer itself, unclamped)
        const src = expr.replace(new RegExp(`len\\(\\s*${name}\\s*\\)`, 'g'), String(len)).trim();
        if (!/^[A-Za-z_0-9+\-\s]+$/.test(src)) return null;
        const toks = src.match(/[A-Za-z_][A-Za-z_0-9]*|\d+|[+\-]/g) || [];
        let total = 0, sign = 1, want = 'term';
        for (const tk of toks) {
          if (tk === '+' || tk === '-') { if (want === 'term') { if (tk === '-') sign = -sign; continue; } sign = tk === '-' ? -1 : 1; want = 'term'; continue; }
          if (want !== 'term') return null;
          let v;
          if (/^\d+$/.test(tk)) v = Number(tk);
          else { const r = vars[tk]; if (typeof r !== 'string' || !/^-?\d+$/.test(r)) return null; v = Number(r); }
          total += sign * v; sign = 1; want = 'op';
        }
        if (want === 'term') return null;
        if (raw) return total;
        const i = total < 0 ? len + total : total;
        return i >= 0 && i < len ? i : null;
      }
      // where a plain assignment's `=` is on the line (its target is a write, not a read); -1 for none or an augmented one
      function plainAssignAt(lineText) {
        const eq = lineText.search(/(?<![=!<>+\-*/%&|^@:])=(?!=)/);
        return /^\s*[^=]*?[+\-*/%&|^@]=(?!=)/.test(lineText) ? -1 : eq;
      }
      function readsOn(lineText, name, vars, len) {
        const eq = plainAssignAt(lineText);
        const re = new RegExp(`\\b${name}\\s*\\[([^\\[\\]:]+)\\]`, 'g'), out = new Set();
        let m; while ((m = re.exec(lineText))) {
          if (eq !== -1 && m.index < eq) continue;      // a plain assignment target is a write, not a read
          const i = evalIndex(m[1], vars, name, len); if (i !== null) out.add(i);
        }
        return [...out];
      }
      // `name[r][c]` reads on a line → ["r,c", …] for the cells of `rows`; r and c evaluated like readsOn's index
      // (in c, len(name) is the row count)
      function gridReads(lineText, name, vars, rows) {
        const eq = plainAssignAt(lineText), S = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`\\b${S}\\s*\\[([^\\[\\]:]+)\\]\\s*\\[([^\\[\\]:]+)\\]`, 'g'), out = new Set();
        let m; while ((m = re.exec(lineText))) {
          if (eq !== -1 && m.index < eq) continue;
          const r = evalIndex(m[1], vars, name, rows.length); if (r === null) continue;
          const c = evalIndex(m[2].replace(new RegExp(`len\\(\\s*${S}\\s*\\)`, 'g'), String(rows.length)), vars, name, rows[r].length);
          if (c !== null) out.add(`${r},${c}`);
        }
        return [...out];
      }
      // anim-3: value-tile identity. Each value tile gets a stable id that FOLLOWS ITS VALUE through the stream: a swap
      // or in-place sort permutes the ids (equal values matched to the same index first, then the nearest one), an
      // insert / append gives the new tile a fresh id and shifts the rest, a pop / remove drops one id, a write keeps
      // the id (the tile stays, its value changes). The tile is keyed val:<id>, so between ANY two drawn steps (forward,
      // back or a long scrub) the motion layer slides each tile from where its value was to where it is.
      // sp26 (fix F2): a shrinking slice assignment on this step's line — `name[a:b] = …` whose replacement is SHORTER
      // than the slice. Returns {a, b, r} (r = replacement length), or null. Bounds evaluated on `before` (names,
      // ints, len(name), + / -; negatives from the end; missing = 0 / len), clamped like Python.
      function sliceShrink(lineText, name, vars, before, after) {
        const S = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const m = lineText.match(new RegExp(`^\\s*${S}\\s*\\[\\s*([^:\\]]*)\\s*:\\s*([^:\\]]*)\\s*\\]\\s*=(?!=)`));
        if (!m || !before || !after) return null;
        const nb = before.length, bound = (t, dflt) => { if (!t.trim()) return dflt; const v = evalIndex(t, vars, name, nb, true); if (v === null) return null; return Math.max(0, Math.min(nb, v < 0 ? v + nb : v)); };
        const a = bound(m[1], 0), b0 = bound(m[2], nb); if (a === null || b0 === null) return null;
        const b = Math.max(a, b0), r = after.length - nb + (b - a);
        if (r < 0 || r >= b - a) return null;                                  // shrink only (growth / same size: unchanged)
        for (let i = 0; i < a; i++) if (before[i] !== after[i]) return null;   // must really be before[:a] + R + before[b:]
        for (let i = b; i < nb; i++) if (before[i] !== after[i - (b - a) + r]) return null;
        return { a, b, r };
      }
      function tileIds(prevVals, prevIds, before, after, fresh, slice = null) {
        const same = (x, y) => x && y && x.length === y.length && x.every((v, i) => v === y[i]);
        const idsB = before ? (same(prevVals, before) ? [...prevIds] : before.map((_, i) => (prevIds && prevIds[i] != null ? prevIds[i] : fresh()))) : null;
        if (!idsB) return after.map(() => fresh());
        const nb = before.length, na = after.length;
        if (slice) return [...idsB.slice(0, slice.a + slice.r), ...idsB.slice(slice.b)];   // sp26: written slots keep their tiles, the cut tiles leave, the tail keeps its tiles (they slide left)
        if (na === nb) {
          const sorted = (x) => [...x].sort().join('\u0001');
          if (sorted(before) !== sorted(after) || same(before, after)) return idsB;   // writes (or nothing): tiles stay
          const used = new Set();
          return after.map((v, i) => {
            let best = -1;
            for (let j = 0; j < nb; j++) if (!used.has(j) && before[j] === v && (best === -1 || Math.abs(j - i) < Math.abs(best - i))) best = j;
            used.add(best); return idsB[best];
          });
        }
        let p = 0; while (p < nb && p < na && before[p] === after[p]) p++;
        let sfx = 0; while (sfx < nb - p && sfx < na - p && before[nb - 1 - sfx] === after[na - 1 - sfx]) sfx++;
        if (na > nb && p + sfx >= nb) return [...idsB.slice(0, p), ...Array.from({ length: na - nb }, fresh), ...idsB.slice(p)];
        if (na < nb && p + sfx >= na) return [...idsB.slice(0, p), ...idsB.slice(p + (nb - na))];
        return after.map((_, i) => (i < nb ? idsB[i] : fresh()));
      }
      function buildListFrames(run, name) {
        const lines = run.code.split('\n');
        let events = 0, capped = false, nextId = 0, pv = null, pid = null;
        const fresh = () => nextId++;
        const spend = (f, n) => {   // the 400-event cap, counted along the stream
          if (!capped && events + n <= EVENT_CAP) { events += n; f.animate = n > 0; } else if (n) capped = true;
          f.cappedFrom = capped; return f;
        };
        return { name, frames: run.steps.map((st) => {
          const A = (st.after || {})[name], B = (st.before || {})[name];
          const other = setFrame(A, B) || gridFrame(A, B, lines[st.line - 1] || '', name, st.before || {});
          if (other) { pv = null; pid = null; return spend(other, other.events); }   // a set or a grid: no value tiles
          const P = seqParse(A), after = P ? P.items : null, before = seqItems(B);   // sp18: list, tuple, deque or str
          const f = { values: after, kind: P && P.kind, maxlen: P && P.maxlen, writes: [], added: [], removed: [], reads: [], animate: false };
          if (!after) return f;
          if (before) {
            const nb = before.length, na = after.length;
            let p = 0; while (p < nb && p < na && before[p] === after[p]) p++;          // common prefix
            let sfx = 0; while (sfx < nb - p && sfx < na - p && before[nb - 1 - sfx] === after[na - 1 - sfx]) sfx++;  // common suffix
            if (na === nb) { for (let i = 0; i < na; i++) if (before[i] !== after[i]) f.writes.push(i); }
            else if (na > nb && p + sfx >= nb) { for (let i = p; i < p + (na - nb); i++) f.added.push(i); }            // pure insert/append
            else if (na < nb && p + sfx >= na) { for (let i = p; i < p + (nb - na); i++) f.removed.push({ at: i, text: before[i] }); }  // pure pop/remove
            else {                                                       // mixed (slice assignment, rebuild): writes on the overlap, then the tail
              for (let i = 0; i < Math.min(na, nb); i++) if (before[i] !== after[i]) f.writes.push(i);
              for (let i = nb; i < na; i++) f.added.push(i);
              for (let i = na; i < nb; i++) f.removed.push({ at: i, text: before[i] });
            }
            // sp26: a shrinking slice — the replacement's slots are written in place (pulse only if the value changed),
            // the cut part of the slice leaves (ghosts in its own slots), and the tail shifts left untouched
            f.slice = sliceShrink(lines[st.line - 1] || '', name, st.before || {}, before, after);
            if (f.slice) {
              const { a, b, r } = f.slice;
              f.writes = []; f.added = []; f.removed = [];
              for (let i = a; i < a + r; i++) if (before[i] !== after[i]) f.writes.push(i);
              for (let i = a + r; i < b; i++) f.removed.push({ at: i, text: before[i] });
            }
            f.reads = readsOn(lines[st.line - 1] || '', name, st.before || {}, nb).filter((i) => !f.writes.includes(i));
            // sp27 (fix F3): coming back under the cap. If the list was over the cap before this step, the stage showed
            // the over-cap note and no boxes — there is nothing on screen to write, remove or read, so the boxes simply
            // reappear (no ghost, no pulses).
            if (nb > CAP) { f.writes = []; f.added = []; f.removed = []; f.reads = []; }
          } else f.added = after.map((_, i) => i);                         // the list appears at this step
          spend(f, f.writes.length + f.added.length + f.removed.length + f.reads.length);
          f.ids = tileIds(pv, pid, before, after, fresh, f.slice || null); pv = after; pid = f.ids;   // anim-3 (+ sp26 slice shrink)
          return f;
        }), events };
      }
      // a set at this step: unordered chips; added / removed by value. `events` counts toward the 400 cap.
      function setFrame(A, B) {
        const after = setItems(A); if (!after) return null;
        const before = setItems(B), had = new Set(before || []), has = new Set(after);
        const f = { kind: 'set', values: after, added: after.filter((v) => !had.has(v)), removed: (before || []).filter((v) => !has.has(v)), animate: false };
        if (before && before.length > CAP) { f.added = []; f.removed = []; }   // nothing was drawn before (over the cap)
        f.events = f.added.length + f.removed.length; return f;
      }
      // a list of lists at this step: cells written ("r,c"), cells read on the line ("r,c"), rows added / removed
      // (found like the list device's pure insert / pop, by whole-row values). `events` counts toward the 400 cap.
      function gridFrame(A, B, lineText, name, vars) {
        const rows = gridRows(A); if (!rows) return null;
        const prev = gridRows(B), f = { kind: 'grid', rows, writes: [], reads: [], added: [], removed: [], animate: false };
        const over = (g) => g.length > CAP || g.some((r) => r.length > CAP);
        if (!prev) f.added = rows.map((_, r) => r);
        else if (!over(prev)) {
          const key = (r) => r.join('\u0001'), nb = prev.length, na = rows.length;
          const cellWrites = (r, q) => rows[r].forEach((v, c) => { if (prev[q][c] !== v) f.writes.push(`${r},${c}`); });
          let p = 0; while (p < nb && p < na && key(prev[p]) === key(rows[p])) p++;
          let sfx = 0; while (sfx < nb - p && sfx < na - p && key(prev[nb - 1 - sfx]) === key(rows[na - 1 - sfx])) sfx++;
          if (na === nb) for (let r = 0; r < na; r++) cellWrites(r, r);
          else if (na > nb && p + sfx >= nb) for (let r = p; r < p + (na - nb); r++) f.added.push(r);
          else if (na < nb && p + sfx >= na) for (let r = p; r < p + (nb - na); r++) f.removed.push({ at: r, cells: prev[r] });
          else {
            for (let r = 0; r < Math.min(na, nb); r++) cellWrites(r, r);
            for (let r = nb; r < na; r++) f.added.push(r);
            for (let r = na; r < nb; r++) f.removed.push({ at: r, cells: prev[r] });
          }
          f.reads = gridReads(lineText, name, vars, prev).filter((rc) => !f.writes.includes(rc));
        }
        f.events = f.writes.length + f.reads.length + f.added.length + f.removed.length; return f;
      }
      // S14: the paste caps (25 values / 14 nodes) re-checked at run time. Code can build a bigger structure than the
      // paste allowed; at a step where it's over the cap the device draws nothing for it and says so plainly (never a
      // silent trim). The Variables panel still shows the full value; the 400-event cap still applies underneath.
      function overCap(head, name, n, cap, unit) {
        head.textContent = `${name} has ${n.toLocaleString()} ${unit}s at this step — the Scratch Pad draws up to ${cap}. The Variables panel still shows all of it.`;
        head.classList.add('sp-overcap'); head.dataset.overcap = String(n);
      }
      function drawList(k) {
        const run = window.scratchRun; if (!run || !run.list) return;
        const L = run.list, f = L.frames[k], box = $('scratch-render');
        const head = el('p', 'muted'); head.id = 'scratch-list-head';
        if (f.kind === 'grid') { drawGrid(k, L, f, head); return; }
        if (f.kind === 'set') { drawSet(k, L, f, head); return; }
        if (!f.values) { head.textContent = `${L.name} isn't ${run.shownAs === 'string' ? 'a string' : 'a list'} at this step${(run.steps[k].after || {})[L.name] === undefined ? ' — not defined yet' : ''}.`; box.replaceChildren(head); return; }
        if (f.values.length > CAP) { overCap(head, L.name, f.values.length, CAP, 'value'); box.replaceChildren(head); return; }   // S14: run-time cap
        const unit = f.kind === 'str' ? 'character' : 'value';   // sp18
        const type = f.kind === 'tuple' ? 'tuple, ' : f.kind === 'deque' ? `deque${f.maxlen != null ? ` (maxlen ${f.maxlen})` : ''}, ` : '';
        head.textContent = `${L.name} — ${type}${f.values.length} ${unit}${f.values.length === 1 ? '' : 's'} · step ${k + 1}` + (f.cappedFrom ? ' · animations off (400-event cap)' : '');
        const row = el('div', 'sp-cells sp-live'); row.id = 'scratch-cells'; row.dataset.kind = 'list'; row.dataset.step = k;
        const a = f.animate;
        const cells = f.values.map((v, i) => {
          const cell = el('div', 'sp-cell' + (a && f.writes.includes(i) ? ' write' : '') + (a && f.added.includes(i) ? ' added' : '') + (a && f.reads.includes(i) ? ' read' : ''));
          const tile = el('div', 'sp-val', v); if (f.ids) tile.dataset.motion = `val:${f.ids[i]}`;   // anim-3: the tile follows its value
          cell.dataset.index = i; cell.dataset.motion = `box:${i}`; cell.append(tile, el('div', 'sp-idx', String(i))); return cell;
        });
        if (a) for (const r of [...f.removed].sort((x, y) => y.at - x.at)) {   // a fading ghost where the box was
          const g = el('div', 'sp-cell gone'); g.setAttribute('aria-hidden', 'true'); g.append(el('div', 'sp-val', r.text), el('div', 'sp-idx', '×'));
          cells.splice(Math.min(r.at, cells.length), 0, g);
        }
        row.append(...cells); box.replaceChildren(head, row);
        drawPointers(k);   // S10: markers under the boxes + the band + the toggles
      }
      const capNote = (f) => (f.cappedFrom ? ' · animations off (400-event cap)' : '');
      const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
      // the grid device: a list of lists as rows of cells, row indices on the left, column indices on top
      function drawGrid(k, L, f, head) {
        const box = $('scratch-render'), R = f.rows.length, C = Math.max(0, ...f.rows.map((r) => r.length));
        if (R > CAP) { overCap(head, L.name, R, CAP, 'row'); box.replaceChildren(head); return; }
        if (C > CAP) { overCap(head, L.name, C, CAP, 'column'); box.replaceChildren(head); return; }
        head.textContent = `${L.name} — list of lists, ${plural(R, 'row')} × ${plural(C, 'column')} · step ${k + 1}` + capNote(f);
        const g = el('div', 'sp-grid'); g.id = 'scratch-grid'; g.dataset.step = k; g.dataset.rows = R; g.dataset.cols = C;
        g.style.setProperty('--cols', String(C));
        g.append(el('span', 'sp-idx'), ...Array.from({ length: C }, (_, c) => el('span', 'sp-idx', String(c))));
        const a = f.animate, rows = f.rows.map((cells, r) => ({ r, cells }));
        if (a) for (const x of [...f.removed].sort((p, q) => q.at - p.at)) rows.splice(Math.min(x.at, rows.length), 0, { r: null, cells: x.cells });
        for (const { r, cells } of rows) {
          const gone = r === null, rowCls = gone ? ' gone sp-gone-row' : a && f.added.includes(r) ? ' added' : '', ghost = gone ? ' sp-gone-row' : '';
          g.append(el('span', 'sp-idx' + ghost, gone ? '×' : String(r)));
          for (let c = 0; c < C; c++) {
            if (c >= cells.length) { g.append(el('span', 'sp-grid-pad' + ghost)); continue; }
            const rc = `${r},${c}`, cell = el('div', 'sp-cell' + rowCls + (a && f.writes.includes(rc) ? ' write' : '') + (a && f.reads.includes(rc) ? ' read' : ''));
            if (gone) cell.setAttribute('aria-hidden', 'true'); else { cell.dataset.row = r; cell.dataset.col = c; }
            cell.append(el('div', 'sp-val', cells[c])); g.append(cell);
          }
        }
        box.replaceChildren(head, g);
      }
      // the set device: unordered chips, no indices
      function drawSet(k, L, f, head) {
        const box = $('scratch-render'), n = f.values.length;
        if (n > CAP) { overCap(head, L.name, n, CAP, 'value'); box.replaceChildren(head); return; }
        head.textContent = `${L.name} — set, ${plural(n, 'value')} · step ${k + 1}` + capNote(f);
        const row = el('div', 'sp-cells sp-set'); row.id = 'scratch-set'; row.dataset.step = k;
        const chip = (v, cls) => {
          const c = el('div', 'sp-cell' + cls); c.dataset.value = v;
          if (cls === ' gone') c.setAttribute('aria-hidden', 'true'); else c.dataset.motion = `chip:${v}`;
          c.append(el('div', 'sp-val', v)); return c;
        };
        for (const v of f.values) row.append(chip(v, f.animate && f.added.includes(v) ? ' added' : ''));
        if (f.animate) for (const v of f.removed) row.append(chip(v, ' gone'));
        box.replaceChildren(head, row);
      }
      // ---- Scratch S10: pointers + the window band — app/SCRATCHPAD-POINTERS.md, exactly (S2; fesp02/pointers.py is
      // the reference). Evaluated on steps[k].after:
      //   Rule 1: v (not the structure) is a pointer iff (a) its repr is an int (-?\d+; bools never), (b) 0 <= v <
      //           len(structure at step k), (c) v is a static index user (the worker's AST walk, routes.py
      //           _index_users). Name hints never decide: they only mark `hinted` (full strength vs lighter);
      //           on a shared cell hinted names label first, then alphabetical.
      //   Rule 2: >= 2 pointers (toggled-off ones count as absent) → the band [min, max], inclusive; else none.
      //   Rule 3: each pointer has an on/off control; off = gone from the marker row and the band from now on, for
      //           the whole run including scrubbing back; per run, per name; a new Run resets; overlay only.
      const HINTS = new Set(['l', 'r', 'left', 'right', 'start', 'end', 'i', 'j', 'lo', 'hi']);
      // sp28 (fix F4): index users that only ever appear as `structure[-name]` count FROM THE END — the cell Python reads
      // is len − value, so the pointer sits there (and Rule 1(b) applies to that resolved cell). A name used any other
      // way in a subscript keeps the plain S10 rule. The label is unchanged.
      function fromEndUsers(code, structure, users) {
        const S = structure.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), out = new Set();
        const subs = [...code.matchAll(new RegExp(`\\b${S}\\s*\\[([^\\[\\]]*)\\]`, 'g'))].map((m) => m[1]);
        for (const u of users) {
          const uses = subs.filter((t) => new RegExp(`\\b${u}\\b`).test(t));
          if (uses.length && uses.every((t) => new RegExp(`^\\s*-\\s*${u}\\s*$`).test(t))) out.add(u);
        }
        return out;
      }
      function buildPointers(run, structure, users) {
        const U = new Set(users), seen = new Set(), FE = fromEndUsers(run.code, structure, users);
        const steps = run.steps.map((st) => {
          const after = st.after || {}, items = seqItems(after[structure]), ptrs = {};   // sp18: list or str
          if (!items) return { length: null, pointers: ptrs };
          for (const [name, rep] of Object.entries(after)) {
            if (name === structure || !U.has(name) || typeof rep !== 'string' || !/^-?\d+$/.test(rep)) continue;
            // sp28: from-the-end users (`s[-k]`) read index −value; sp31 (fix): a NEGATIVE effective index resolves the way
            // Python reads it — len + index (`k = -1` → the last cell), in any expression context. Rule 1(b) then applies
            // to the resolved cell (so −len … −1 draw; below −len stays off, as Python would raise IndexError).
            const eff = FE.has(name) ? -Number(rep) : Number(rep), v = eff < 0 ? items.length + eff : eff;
            if (v >= 0 && v < items.length) { ptrs[name] = { index: v, hinted: HINTS.has(name), ...(FE.has(name) ? { fromEnd: true } : {}) }; seen.add(name); }
          }
          return { length: items.length, pointers: Object.fromEntries(Object.entries(ptrs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
        });
        return { structure, users: [...U].sort(), names: [...seen].sort(), steps, off: new Set(), fromEnd: [...FE].sort() };
      }
      function pointerState(k) {   // the overlay at step k after Rule 3: {pointers (on only), window}
        const P = window.scratchRun && window.scratchRun.pointers; if (!P) return null;
        const on = Object.fromEntries(Object.entries(P.steps[k].pointers).filter(([n]) => !P.off.has(n)));
        const idx = Object.values(on).map((p) => p.index).sort((a, b) => a - b);
        return { pointers: on, window: idx.length >= 2 ? [idx[0], idx[idx.length - 1]] : null };
      }
      // ---- anim-ic: the iteration cursor (Andrew's playtest fix). A loop that walks the list — `for n in nums`,
      // `for i in range(len(nums))`, `for i, x in enumerate(nums)` — gets a cursor on the element being visited.
      // Deterministic: the k-th time the loop variable is assigned at the for-line (a header step whose NEXT step is
      // in the loop body — the tracer's own iteration rule) puts the cursor on index k, so duplicate values still
      // advance 0, 1, 2. The header step that exits the loop removes the cursor; visited elements keep a soft mark.
      // Steps deeper in the call stack (a function called from the body) keep the cursor where it is. No loop over
      // the list → no cursor; loops over the list nested inside one another → no cursor (which one "is" the
      // iteration is ambiguous; the S10 pointers still show index variables). Derived from the stream + the code
      // text only; nothing new from the worker.
      function buildCursor(run, structure) {
        const lines = run.code.split('\n'), ind = (t) => t.length - t.trimStart().length;
        const S = structure.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pats = [[new RegExp(`^${S}$`), 'each'], [new RegExp(`^range\\(\\s*len\\(\\s*${S}\\s*\\)\\s*\\)$`), 'index'], [new RegExp(`^enumerate\\(\\s*${S}\\s*\\)$`), 'index']];
        const loops = [];
        lines.forEach((t, i) => {
          const m = t.match(/^\s*for\s+([A-Za-z_]\w*)(?:\s*,\s*[A-Za-z_]\w*)?\s+in\s+(.+?)\s*:\s*(#.*)?$/); if (!m) return;
          const kind = (pats.find(([re]) => re.test(m[2].trim())) || [])[1]; if (!kind) return;
          let end = i; for (let j = i + 1; j < lines.length; j++) { if (!lines[j].trim()) continue; if (ind(lines[j]) <= ind(t)) break; end = j; }
          loops.push({ line: i + 1, body: [i + 2, end + 1], name: m[1], kind });
        });
        const nested = (a, b) => a !== b && b.line > a.line && b.line <= a.body[1];
        const usable = loops.filter((a) => !loops.some((b) => nested(a, b) || nested(b, a)));
        if (!usable.length) return null;
        const depth = (k) => (run.stacks && run.stacks[k] ? run.stacks[k].depth : 1);
        // the step after k in k's own frame or a shallower one: a header that calls a function (`for x in walk(nums)`)
        // is judged by the line after the call completes, not by the callee's lines or its own resume step
        const nextSame = (k) => {
          const st = run.steps[k];
          for (let j = st.calls && st.resumed_at != null ? st.resumed_at + 1 : k + 1; j < run.steps.length; j++) if (depth(j) <= depth(k)) return run.steps[j];
          return undefined;
        };
        const state = new Map(usable.map((L) => [L, { count: 0, active: false, depth: null, visited: [] }]));
        const frames = run.steps.map((st, k) => {
          const out = [];
          for (const L of usable) {
            const z = state.get(L), nxt = nextSame(k);
            if (st.resume && st.line === L.line) { /* the header's call completing: same iteration as its call step */ }
            else if (st.line === L.line && (z.depth === null || depth(k) <= z.depth)) {
              const entering = nxt && nxt.line >= L.body[0] && nxt.line <= L.body[1];
              if (entering) { if (!z.active) { z.count = 0; z.visited = []; } z.count += 1; z.active = true; z.depth = depth(k); }
              else { z.active = false; }
            } else if (z.active && depth(k) <= z.depth && !(st.line >= L.body[0] && st.line <= L.body[1])) z.active = false;   // left the loop another way (break)
            const len = (seqItems((st.after || {})[structure]) || []).length, idx = z.count - 1;   // sp18
            if (z.active && idx >= 0 && idx < len) { if (!z.visited.includes(idx)) z.visited.push(idx); out.push({ name: L.name, kind: L.kind, index: idx, visited: [...z.visited] }); }
            else if (z.visited.length) out.push({ name: L.name, kind: L.kind, index: null, visited: [...z.visited] });
          }
          return out;
        });
        return { loops: usable.map((L) => ({ line: L.line, name: L.name, kind: L.kind })), frames };
      }
      function drawPointers(k) {
        const P = window.scratchRun && window.scratchRun.pointers, row = $('scratch-cells');
        const old = $('scratch-ptr-toggles'); if (old) old.remove();
        if (!P || !row || !row.classList.contains('sp-live')) return;
        const S = pointerState(k);
        const live = [...row.querySelectorAll('.sp-cell:not(.gone)')];
        // anim-2: fixed label slots. Every name that is ever a pointer in this run owns one slot row, in the S10 label
        // order (hinted first, then alphabetical), and every cell reserves all the slots. So a label never moves up or
        // down when another pointer arrives at / leaves its cell, and a pointer gliding along the row stays on its own
        // slot line (a straight path over the cells in between).
        // anim-ic: cursors (one per iterating loop) take their own fixed slots in the same label order. An index loop
        // whose variable is already drawn as an S10 pointer on the same box doesn't get a second label — the pointer
        // IS the cursor there; the box still gets the visiting / visited marks.
        const CU = (window.scratchRun.cursor && window.scratchRun.cursor.frames[k]) || [];
        const cursorNames = (window.scratchRun.cursor ? window.scratchRun.cursor.loops.map((L) => L.name) : []).filter((n) => !P.names.includes(n)).map((n) => 'cursor:' + n);
        const slotOrder = [...P.names, ...cursorNames].sort((a, b) => { const A = a.replace(/^cursor:/, ''), B = b.replace(/^cursor:/, ''); return (HINTS.has(B) - HINTS.has(A)) || (A < B ? -1 : A > B ? 1 : 0); });
        live.forEach((cell, i) => {
          const marks = el('div', 'sp-ptrs');
          for (const name of slotOrder) {
            if (name.startsWith('cursor:')) {
              const c = CU.find((x) => 'cursor:' + x.name === name && x.index === i);
              if (c) { const m = el('span', 'sp-cursor', '▲ ' + noAddress(c.name)); m.dataset.cursor = c.name; m.dataset.motion = `ptr:${name}`; marks.append(m); }
              else { const gap = el('span', 'sp-slot'); gap.setAttribute('aria-hidden', 'true'); marks.append(gap); }
              continue;
            }
            const p = S.pointers[name];
            if (p && p.index === i) { const m = el('span', 'sp-ptr' + (p.hinted ? ' hinted' : ''), '▲ ' + noAddress(name)); m.dataset.ptr = name; m.dataset.motion = `ptr:${name}`; marks.append(m); }
            else { const gap = el('span', 'sp-slot'); gap.setAttribute('aria-hidden', 'true'); marks.append(gap); }
          }
          cell.append(marks);
          if (CU.some((c) => c.index === i)) cell.classList.add('iter-cur');
          else if (CU.some((c) => c.visited.includes(i))) cell.classList.add('iter-seen');
          if (S.window && i >= S.window[0] && i <= S.window[1]) cell.classList.add('in-window', ...(i === S.window[0] ? ['win-lo'] : []), ...(i === S.window[1] ? ['win-hi'] : []));
        });
        row.dataset.window = S.window ? S.window.join(',') : '';
        // sp25 (fix F1): at an IndexError's own step, an index that is past the end of the structure has nothing to
        // point at, so S10 draws nothing exactly where the code breaks. Find `name[expr]` on the error line whose
        // index (evaluated on that step's `before`) is ≥ the length, and show one marker cell after the last box:
        // "▲ i = 3" / "[10]" over "past the end". High side only; error step only; S10 rules unchanged.
        const run = window.scratchRun, es = run && run.errorStep;
        if (es && es.index === k && es.kind === 'IndexError') {
          const st = run.steps[k], text = run.code.split('\n')[(st.line || 0) - 1] || '', len = live.length;
          const re = new RegExp(`\\b${P.structure}\\s*\\[([^\\[\\]:]+)\\]`, 'g'); let m, hit = null;
          while ((m = re.exec(text))) { const v = evalIndex(m[1], st.before || {}, P.structure, len, true); if (v !== null && v >= len) { hit = { expr: m[1].trim(), v }; break; } }
          if (hit) {
            const past = el('div', 'sp-past'); past.id = 'scratch-past-end'; past.dataset.index = hit.v;
            past.append(el('div', 'sp-past-box', '·'), el('div', 'sp-past-label', /^[A-Za-z_]\w*$/.test(hit.expr) ? `▲ ${hit.expr} = ${hit.v}` : `[${hit.v}]`), el('div', 'sp-past-note', 'past the end'));
            row.append(past);
          }
        }
        // anim-1: the band is one element per wrapped line of the row (keyed band:<line>), positioned behind the cells,
        // so a step change can tween its x and width instead of re-painting cell backgrounds. Geometry only.
        if (S.window) {
          const inWin = live.filter((c, i) => i >= S.window[0] && i <= S.window[1]), lines = [];
          for (const c of inWin) { const last = lines[lines.length - 1]; if (last && last.top === c.offsetTop) last.cells.push(c); else lines.push({ top: c.offsetTop, cells: [c] }); }
          lines.forEach((ln, li) => {
            const a = ln.cells[0], z = ln.cells[ln.cells.length - 1], b = el('div', 'sp-band'); b.dataset.motion = `band:${li}`; b.dataset.motionSize = '1'; b.setAttribute('aria-hidden', 'true');
            b.style.setProperty('--band-x', `${a.offsetLeft}px`); b.style.setProperty('--band-y', `${a.offsetTop}px`);
            b.style.setProperty('--band-w', `${z.offsetLeft + z.offsetWidth - a.offsetLeft}px`); b.style.setProperty('--band-h', `${a.offsetHeight}px`);
            row.prepend(b);
          });
        }
        if (!P.names.length) return;
        const bar = el('div', 'sp-ptr-toggles'); bar.id = 'scratch-ptr-toggles';
        bar.append(el('span', 'muted', 'Pointers:'));
        for (const n of P.names) {
          const on = !P.off.has(n);
          const b = el('button', 'btn ghost sp-ptr-toggle' + (on ? '' : ' off'), (on ? '▲ ' : '✕ ') + n);
          b.type = 'button'; b.dataset.ptr = n; b.setAttribute('aria-pressed', String(on));
          b.title = on ? `Hide ${n} — it isn't really a pointer` : `Show ${n} again`;
          b.addEventListener('click', () => { if (P.off.has(n)) P.off.delete(n); else P.off.add(n); drawList(window.scratchRun.current); });
          bar.append(b);
        }
        $('scratch-render').append(bar);
      }
      // ---- Scratch S11: the dict device — key/value cards with the kit-jar semantics (stage_emitter.py: a new key →
      // container_appear + container_add; a key's value changing → container_add, i.e. the card updates and
      // flashes). A key that disappears (del / pop) removes its card (shown fading out for that step). Which dict:
      // the first variable holding a dict at the run's last step (definition order) — it renders under the S9 list
      // device for List/String, and is the only device for the Dict type. Keys and values are the stream's reprs,
      // addresses stripped (S8 rule). Its own 400-event cap, counted like S9's.
      function splitTop(body, sep) {   // top-level split on `sep`, aware of brackets and quotes
        const out = []; let depth = 0, q = null, start = 0;
        for (let i = 0; i < body.length; i++) {
          const c = body[i];
          if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
          if (c === "'" || c === '"') q = c;
          else if ('([{<'.includes(c)) depth++;
          else if (')]}>'.includes(c)) depth--;
          else if (c === sep && depth === 0) { out.push(body.slice(start, i)); start = i + 1; }
        }
        out.push(body.slice(start)); return out;
      }
      function dictEntries(repr) {     // "{'a': 1, 'b': [2, 3]}" → [["'a'", "1"], ["'b'", "[2, 3]"]]; null if not a dict repr
        if (typeof repr !== 'string') return null;
        const t = repr.trim(); if (t[0] !== '{' || t[t.length - 1] !== '}') return null;
        const body = t.slice(1, -1); if (!body.trim()) return [];
        const out = [];
        for (const part of splitTop(body, ',')) {
          const kv = splitTop(part, ':'); if (kv.length < 2) return null;   // a set repr {1, 2} is not a dict
          out.push([noAddress(kv[0].trim()), noAddress(kv.slice(1).join(':').trim())]);
        }
        return out;
      }
      // a dict-like repr → {type, entries}: a dict, Counter, OrderedDict (either repr form) or defaultdict (any
      // default factory); null otherwise. type is 'dict', 'Counter', 'OrderedDict' or 'defaultdict(<factory>)'.
      function dictLike(repr) {
        if (typeof repr !== 'string') return null;
        const t = noAddress(repr).trim();
        if (t[0] === '{') { const e = dictEntries(t); return e && { type: 'dict', entries: e }; }
        const m = t.match(/^(Counter|OrderedDict|defaultdict)\(([\s\S]*)\)$/); if (!m) return null;
        let type = m[1], body = m[2].trim();
        if (type === 'defaultdict') {   // defaultdict(<class 'list'>, {...}) — the dict is the last top-level part
          const parts = splitTop(body, ','); if (parts.length < 2) return null;
          type = `defaultdict(${factoryName(parts.slice(0, -1).join(',').trim())})`; body = parts[parts.length - 1].trim();
        }
        if (!body) return { type, entries: [] };   // Counter() / OrderedDict()
        if (body[0] === '{') { const e = dictEntries(body); return e && { type, entries: e }; }
        const pairs = topItems(body); if (!pairs || type !== 'OrderedDict') return null;   // OrderedDict([('a', 1), …])
        const entries = [];
        for (const p of pairs) { const kv = tupleItems(p); if (!kv || kv.length !== 2) return null; entries.push(kv); }
        return { type, entries };
      }
      function factoryName(f) {   // "<class 'list'>" → list, "<function <lambda>>" → lambda, "None" → None
        const c = f.match(/^<class '(?:[\w.]*\.)?(\w+)'>$/); if (c) return c[1];
        const fn = f.match(/^<(?:function|built-in function|built-in method) (.+)>$/); if (fn) return fn[1] === '<lambda>' ? 'lambda' : fn[1];
        return f;
      }
      // every variable holding something dict-like at the run's last step, in definition order
      function dictNames(run) {
        const last = run.steps.length ? (run.steps[run.steps.length - 1].after || {}) : {};
        return Object.keys(last).filter((n) => dictLike(last[n]) !== null);
      }
      function buildDictFrames(run, name) {   // its own 400-event cap per dict
        let events = 0, capped = false;
        return { name, frames: run.steps.map((st) => {
          const A = dictLike((st.after || {})[name]), Bd = dictLike((st.before || {})[name]);
          const after = A && A.entries, before = Bd && Bd.entries;
          const f = { entries: after, type: A && A.type, added: [], updated: [], removed: [], animate: false };
          if (!after) return f;
          const B = new Map(before || []), Am = new Map(after);
          for (const [k, v] of after) { if (!B.has(k)) f.added.push(k); else if (B.get(k) !== v) f.updated.push(k); }
          (before || []).forEach(([k, v], i) => { if (!Am.has(k)) f.removed.push([k, v, i]); });   // anim-4: + its slot in the old order
          const n = f.added.length + f.updated.length + f.removed.length;
          if (!capped && events + n <= EVENT_CAP) { events += n; f.animate = n > 0; } else if (n) capped = true;
          f.cappedFrom = capped;
          return f;
        }), events };
      }
      function dictFrames(run, name) {   // built once per name, on demand (the picker)
        run.dictCache = run.dictCache || {};
        return run.dictCache[name] || (run.dictCache[name] = buildDictFrames(run, name));
      }
      function dictPicker(run, D) {   // more than one dict-like variable: buttons to pick which one is drawn
        const bar = el('div', 'sp-ptr-toggles'); bar.id = 'scratch-dict-pick';
        bar.setAttribute('role', 'radiogroup'); bar.setAttribute('aria-label', 'Which dict to draw');
        bar.append(el('span', 'muted', 'Show:'));
        for (const n of run.dictNames) {
          const b = el('button', 'btn sp-ptr-toggle' + (n === D.name ? '' : ' ghost'), n);
          b.type = 'button'; b.dataset.dict = n; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(n === D.name));
          b.addEventListener('click', () => { run.dict = dictFrames(run, n); drawDict(run.current); });
          bar.append(b);
        }
        return bar;
      }
      function drawDict(k) {
        const run = window.scratchRun; if (!run || !run.dict) return;
        const D = run.dict, f = D.frames[k], box = $('scratch-render');
        const prev = $('scratch-dict'); if (prev) prev.remove();
        if (!run.list && !run.dep && current() === 'dict') box.replaceChildren();   // the Dict type: the cards are the whole stage
        // (String / no-paste: the cards sit under whatever the stage shows; List: under the live boxes)
        const sec = el('div', 'sp-dict'); sec.id = 'scratch-dict'; sec.dataset.name = D.name; sec.dataset.step = k;
        const head = el('p', 'muted'); head.id = 'scratch-dict-head';
        sec.append(head); if ((run.dictNames || []).length > 1) sec.append(dictPicker(run, D));
        box.append(sec);
        if (!f.entries) { head.textContent = `${D.name} isn't a dict at this step${(run.steps[k].after || {})[D.name] === undefined ? ' — not defined yet' : ''}.`; return; }
        if (f.entries.length > CAP) { overCap(head, D.name, f.entries.length, CAP, 'key'); return; }   // S14: run-time cap
        head.textContent = `${D.name} — ${f.type === 'dict' ? '' : f.type + ', '}${plural(f.entries.length, 'key')}` + (run.list ? '' : ` · step ${k + 1}`) + capNote(f);
        const grid = el('div', 'sp-cards'); grid.id = 'scratch-cards';
        const a = f.animate;
        const card = (key, val, cls) => { const c = el('div', 'sp-card' + cls); c.dataset.key = key; if (!cls.includes('gone')) c.dataset.motion = `card:${key}`; c.append(el('div', 'sp-key', key), el('div', 'sp-cv', val)); return c; };
        for (const [key, val] of f.entries) grid.append(card(key, val, (a && f.added.includes(key) ? ' added' : '') + (a && f.updated.includes(key) ? ' updated' : '')));
        // anim-4: the deleted card's ghost sits in its OLD slot and shrinks out there, so the cards after it close the gap
        if (a) for (const [key, val, at] of f.removed) { const g = card(key, val, ' gone'); g.setAttribute('aria-hidden', 'true'); grid.insertBefore(g, grid.children[at] || null); }
        sec.append(grid);
      }
      // ---- Scratch S12: the graph device — assembly + traversal, from the stored stream only. Roles (all from the
      // trace + the worker's static walk, routes.py _index_users / _walk_roles; no problem-specific names):
      //   graph     — the pasted graph's name (S5 contract: `graph`); at step k, after[graph] as a dict of lists.
      //               Nodes = keys ∪ targets; a node/edge is "present" once the run has defined it (assembly).
      //   current   — an index user of graph[...] (`graph[node]` → node) holding a node value. A change of
      //               current is an ARRIVAL (a visit) when it happens on a function's first body line (a call) or
      //               when that variable is reassigned on the step (`node = todo.pop()`); any other change is a
      //               return — backtracking, shown as current but not counted as a visit.
      //   rejected  — a reassignment arrival followed, with no variable changed and no call in between, by a step
      //               on a `continue` line (`if node in seen: continue`): the pop is thrown away, not a visit.
      //   frontier  — the worker's static frontier (routes.py _frontier): the container a current-node variable is
      //               popped from (queue / stack / heap). f.waiting = the nodes in it at the step, in container order
      //               (for a tuple item, its first item that is a node). Each pushed copy remembers its parent: the
      //               current node at the push step, when the map has parent>node.
      //   walked    — a call arrival walks the call step's current → the callee's current; a popped (and accepted)
      //               copy walks its parent → the node; both when the map has that edge. Walked edges form the tree
      //               (f.tree, the discovery edges so far).
      //   states    — per node: current; waiting (in the frontier); done (arrived at, not current); found (in a seen
      //               set, none of those). Drawn: done = the visited fill, waiting = a dashed ring, found = faint.
      //   visited   — every node arrived at so far ∪ the members of any set of nodes in scope (a seen set).
      //   revisit   — arriving at a node already arrived at: the node gets a ×N badge and the revisit mark.
      //   skipped   — a neighbour check (a step on `for nxt in graph[...]` that binds nxt — the next step is the
      //               loop's first body line) finding a node that is already visited and ≠ current makes that edge
      //               pending; the next check from the same node, or any move that isn't a call along that edge,
      //               makes it skipped (from then on).
      // Every frame also emits stage-contract v2 events (node_add, edge_add, node_current, node_visit, edge_skip)
      // into run.graph.events, framed by scene_open … scene_close, so the stream can be checked by stage_check.py.
      const nodeLabel = (r) => noAddress(/^'.*'$|^".*"$/.test(r) ? r.slice(1, -1) : r);
      function adjacency(repr) {      // dict-of-lists repr → Map(node → [targets]) of reprs, or null (a defaultdict, and set / tuple values, too)
        const d = dictLike(repr), es = d && d.entries; if (!es) return null;
        const m = new Map();
        for (const [k, v] of es) { const t = topItems(v) || tupleItems(v.trim()) || setItems(v.trim()); if (!t) return null; m.set(k, t); }
        return m;
      }
      function setItems(repr) {        // "{'a', 'b'}" / "set()" → reprs, or null
        if (repr === 'set()') return [];
        if (typeof repr !== 'string' || repr[0] !== '{' || repr[repr.length - 1] !== '}' || dictEntries(repr) !== null) return null;
        return splitTop(repr.slice(1, -1), ',').map((x) => noAddress(x.trim())).filter((x) => x !== '');
      }
      // the frontier's items before (prev keys) and now (next keys) → {from: next index → prev index or -1 (pushed),
      // gone: prev indices popped}. A queue / stack keeps its kept run in order: the fewest pops at either end plus
      // pushes at either end that explain the change. A heap reorders, so it matches equal items instead.
      function alignFrontier(prev, next, heap) {
        const from = next.map(() => -1);
        if (!heap) {
          let best = null;
          const tries = [];   // at most a few pops a step (or all of it gone); anything else falls back to matching
          for (let a = 0; a <= Math.min(4, prev.length); a++) for (let b = 0; b <= Math.min(4, prev.length - a); b++) tries.push([a, b]);
          tries.push([prev.length, 0]);
          for (const [a, b] of tries) {
            const kept = prev.slice(a, prev.length - b), cost = a + b + next.length - kept.length;
            if (kept.length > next.length || (best && cost >= best.cost)) continue;
            for (const p of new Set([0, next.length - kept.length])) {
              if (kept.every((x, i) => next[p + i] === x)) { best = { a, b, p, cost, n: kept.length }; break; }
            }
          }
          if (best) {
            for (let i = 0; i < best.n; i++) from[best.p + i] = best.a + i;
            return { from, gone: prev.map((_, i) => i).filter((i) => i < best.a || i >= prev.length - best.b) };
          }
        }
        const used = new Set();
        next.forEach((x, j) => { const i = prev.findIndex((y, i2) => y === x && !used.has(i2)); if (i !== -1) { used.add(i); from[j] = i; } });
        return { from, gone: prev.map((_, i) => i).filter((i) => !used.has(i)) };
      }
      function buildGraphFrames(run, G, roles, pasted) {
        const order = [...(pasted || [])], known = new Set(order), edgeOrder = [], edgeKnown = new Set();
        const adj = run.steps.map((st) => adjacency((st.after || {})[G]));
        for (const m of adj) if (m) for (const [a, outs] of m) for (const n of [a, ...outs]) if (!known.has(n)) { known.add(n); order.push(n); }
        for (const m of adj) if (m) for (const [a, outs] of m) for (const b of outs) { const e = `${a}>${b}`; if (!edgeKnown.has(e)) { edgeKnown.add(e); edgeOrder.push([a, b]); } }
        const isNode = (r) => typeof r === 'string' && known.has(r);
        const curVars = (roles.index_users || []).filter((n) => n !== G), candVars = roles.loop_users || [], entry = new Set(roles.entry_lines || []);
        const loops = new Map((roles.loop_lines || []).map((l) => [l.line, l])), conts = new Set(roles.continue_lines || []);
        const fronts = roles.frontier || [], steps = run.steps, branchAt = new Map((run.branches || []).map((b) => [b.line, b]));
        // a frontier item (a node, or a tuple / list holding one) → the node it carries, or null
        const itemNode = (r) => { if (isNode(r)) return r; const p = seqParse(r); return p && p.kind !== 'str' ? p.items.find(isNode) || null : null; };
        const changed = (st) => { const b = st.before || {}, a = st.after || {}; for (const v of new Set([...Object.keys(b), ...Object.keys(a)])) if (b[v] !== a[v]) return true; return false; };
        // look ahead from a pop at step k: a `continue` before anything changes (or any call) means it was rejected
        const rejectedPop = (k) => {
          for (let j = k + 1; j < steps.length && j <= k + 50; j++) {
            const st = steps[j];
            if (conts.has(st.line)) return true;
            if (st.calls || st.resume || changed(st)) return false;
          }
          return false;
        };
        const ev = [{ type: 'scene_open', title: 'Scratch Pad', job: 'your code, on the map' }];
        const nid = (n) => `node:${nodeLabel(n)}`, M = `map:${G}`;
        const added = new Set(), addedE = new Set(), visited = new Set(), counts = new Map(), skipped = new Set(), tree = [];
        const parentOf = new Map();   // node → the node it was last walked to from (its discovery parent / caller)
        let curVar = null, prevCur = null, pending = null, rejecting = false, events = 0, capped = false;
        let model = [], modelRepr = null, popped = null;   // the frontier's copies [{key, node, parent}] as last seen
        const skip = (a, b) => { const e = `${a}>${b}`; if (!skipped.has(e)) { skipped.add(e); ev.push({ type: 'edge_skip', map: M, from: nid(a), to: nid(b) }); } };
        const frames = run.steps.map((st, k) => {
          const after = st.after || {}, before = st.before || {}, m = adj[k], n0 = ev.length;
          const f = { present: [], edges: [], newNodes: [], newEdges: [], cur: null, arrival: false, rejected: false, rejectedNow: false, walked: null, cand: null, animate: false };
          if (m) {
            for (const [a, outs] of m) for (const n of [a, ...outs]) if (!f.present.includes(n)) f.present.push(n);
            for (const [a, outs] of m) for (const b of outs) f.edges.push([a, b]);
            for (const n of order) if (f.present.includes(n) && !added.has(n)) { added.add(n); f.newNodes.push(n); ev.push({ type: 'node_add', map: M, id: nid(n), label: nodeLabel(n) }); }
            for (const [a, b] of f.edges) { const e = `${a}>${b}`; if (!addedE.has(e)) { addedE.add(e); f.newEdges.push(e); ev.push({ type: 'edge_add', map: M, from: nid(a), to: nid(b) }); } }
          }
          if (!(curVar && isNode(after[curVar]))) curVar = curVars.find((v) => isNode(after[v])) || null;
          const cur = curVar ? after[curVar] : null;
          f.cur = cur;
          // the check made at this step: when its test reads a neighbour loop's variable, it decides the edge
          // current > that neighbour — True (the body runs) accepts it, False rejects it
          const dec = run.decisions ? run.decisions[k] : null, br = dec && branchAt.get(dec.line);
          f.check = null;
          if (br && cur && m) {
            const lp = (roles.loop_lines || []).find((l) => (br.names || []).includes(l.var) && isNode(after[l.var]));
            if (lp && (m.get(cur) || []).includes(after[lp.var])) f.check = { edge: `${cur}>${after[lp.var]}`, value: dec.value };
          }
          // the frontier at this step: align the container's items with the copies last seen to tell pops from pushes
          f.waiting = []; f.frontier = null;
          const fr = fronts.find((x) => typeof after[x.var] === 'string' && seqParse(after[x.var]));
          if (!fr) { model = []; modelRepr = null; }
          else {
            const items = seqParse(after[fr.var]).items, parentNow = cur || prevCur;
            let gone = [], fresh = [];
            if (after[fr.var] !== modelRepr) {
              const al = alignFrontier(model.map((c) => c.key), items, fr.kind === 'heap');
              gone = al.gone.map((i) => model[i]);
              model = items.map((key, i) => {
                if (al.from[i] !== -1) return model[al.from[i]];
                const node = itemNode(key);
                fresh.push(i);
                return { key, node, parent: node && parentNow && parentNow !== node && m && (m.get(parentNow) || []).includes(node) ? parentNow : null };
              });
              modelRepr = after[fr.var];
              const out = gone.find((c) => c.node);
              if (out && fr.pop_lines.includes(st.line)) popped = out;
            }
            f.waiting = model.map((c) => c.node).filter(Boolean);
            f.frontier = { var: fr.var, kind: fr.kind, items: model.map((c, i) => ({ key: c.key, node: c.node, pushed: fresh.includes(i) })), popped: gone.map((c) => c.key) };
          }
          const moved = !!(cur && cur !== prevCur && added.has(cur));
          if (moved) {
            rejecting = false;
            const call = entry.has(st.line) && k > 0 && !!steps[k - 1].calls;
            let from = null;
            if (call && prevCur && m && (m.get(prevCur) || []).includes(cur)) { from = prevCur; f.walked = `${prevCur}>${cur}`; }
            ev.push({ type: 'node_current', map: M, id: nid(cur) });
            if (entry.has(st.line) || before[curVar] !== after[curVar]) {
              if (!entry.has(st.line) && rejectedPop(k)) { rejecting = true; f.rejectedNow = true; }
              else { f.arrival = true; counts.set(cur, (counts.get(cur) || 0) + 1); }
            }
            else f.returned = true;   // current changed with no call / reassignment: a return (backtracking)
            // an accepted pop walks from the popped copy's parent (the node current when that copy was pushed)
            if (f.arrival && !f.walked && popped && popped.node === cur && popped.parent) { from = popped.parent; f.walked = `${from}>${cur}`; }
            if (from !== null) parentOf.set(cur, from);
            popped = null;
            if (pending && f.walked !== pending.join('>')) skip(...pending);
            pending = null;
          }
          if (f.walked && !tree.includes(f.walked)) tree.push(f.walked);
          f.rejected = rejecting;
          if (cur) prevCur = cur;
          const nowVisited = new Set(counts.keys());
          for (const v of Object.values(after)) { const xs = setItems(v); if (xs && xs.length && xs.every(isNode)) xs.forEach((x) => nowVisited.add(x)); }
          for (const n of order) if (nowVisited.has(n) && !visited.has(n) && added.has(n)) { visited.add(n); ev.push({ type: 'node_visit', map: M, id: nid(n) }); }
          const cv = candVars.find((v) => isNode(after[v])); f.cand = cv ? after[cv] : null;
          // a neighbour check: this step is the `for` line and the next one is its body — the loop bound a neighbour
          // (the same value twice in a row still counts; the loop's exit step and a return's resume don't)
          const loop = loops.get(st.line), nx = steps[k + 1], cand = loop && after[loop.var];
          if (loop && nx && nx.line === loop.body && !nx.resume && !moved && isNode(cand)) {
            if (pending && pending[1] !== cand && prevCur === pending[0]) { skip(...pending); pending = null; }
            if (prevCur && cand !== prevCur && visited.has(cand) && m && (m.get(prevCur) || []).includes(cand) && !skipped.has(`${prevCur}>${cand}`)) pending = [prevCur, cand];
          }
          f.visited = [...visited]; f.counts = Object.fromEntries(counts); f.skipped = [...skipped]; f.tree = [...tree];
          // the path to the start: the current node's discovery parents back to the root of its tree
          f.pathNodes = []; f.path = [];
          for (let n = cur; n != null && !f.pathNodes.includes(n); n = parentOf.get(n)) f.pathNodes.unshift(n);
          f.pathNodes.slice(1).forEach((n, i) => f.path.push(`${f.pathNodes[i]}>${n}`));
          const waitSet = new Set(f.waiting);
          f.states = {};
          for (const n of order) {
            if (n === cur) f.states[n] = 'current';
            else if (counts.has(n)) f.states[n] = 'done';
            else if (waitSet.has(n)) f.states[n] = 'waiting';
            else if (nowVisited.has(n)) f.states[n] = 'found';
          }
          const n = ev.length - n0;
          if (!capped && events + n <= EVENT_CAP) { events += n; f.animate = n > 0 || f.arrival || f.rejectedNow; } else if (n) capped = true;
          f.cappedFrom = capped;
          return f;
        });
        if (run.error) ev.push({ type: 'error_flash', text: `${run.error.type}: ${run.error.message}`, ...(prevCur && added.has(prevCur) ? { at: nid(prevCur) } : {}) });
        else ev.push({ type: 'caption', role: 'final', text: (run.stdout || '').trim() });
        ev.push({ type: 'scene_close' });
        // S14: the map's slots = the nodes the run actually builds (the pasted ones only while nothing is built yet),
        // at most NODE_CAP of them, in first-seen order — so the layout is stable at every step that's within the cap
        // and pasted-but-unused nodes don't linger as pending slots.
        const ever = new Set(); frames.forEach((fr) => fr.present.forEach((n) => ever.add(n)));
        const slots = (ever.size ? order.filter((n) => ever.has(n)) : order).slice(0, NODE_CAP);
        return { name: G, order: slots, allOrder: order, edgeOrder, frames, events: ev, animated: events };
      }
      function drawGraph(k) {
        const run = window.scratchRun; if (!run || !run.graph) return;
        const Gr = run.graph, f = Gr.frames[k], box = $('scratch-render');
        const NS = 'http://www.w3.org/2000/svg', W = 400, H = 340, CX = 200, CY = 160, RAD = 118, R = 18;
        const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'sp-graph sp-graph-live'); svg.id = 'scratch-graph'; svg.dataset.step = k;
        const mk = (tag, attrs, parent = svg) => { const n = document.createElementNS(NS, tag); for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, v); parent.append(n); return n; };
        const pos = {}; Gr.order.forEach((n, i) => { const a = -Math.PI / 2 + 2 * Math.PI * i / Math.max(1, Gr.order.length); pos[n] = [CX + RAD * Math.cos(a), CY + RAD * Math.sin(a)]; });
        const present = new Set(f.present), live = new Set(f.edges.map(([a, b]) => `${a}>${b}`)), skipped = new Set(f.skipped), visited = new Set(f.visited), an = f.animate;
        const tree = new Set(f.tree), filled = graphFilled(f), onPath = new Set(f.path), pathNodes = new Set(f.pathNodes.length > 1 ? f.pathNodes : []);
        const gE = mk('g', { class: 'sp-edges' }), gN = mk('g', { class: 'sp-nodes' });
        for (const [a, b] of Gr.edgeOrder) {
          if (!(a in pos) || !(b in pos)) continue;   // S14: an edge to a node outside the drawn slots
          const e = `${a}>${b}`, chk = f.check && f.check.edge === e ? (f.check.value ? ' check-yes' : ' check-no') : '';
          const cls = ['sp-edge', live.has(e) ? '' : 'pending', skipped.has(e) ? 'skipped' : '', tree.has(e) ? 'tree' : '', onPath.has(e) ? 'on-path' : '', an && f.walked === e ? 'walked' : '', an && f.newEdges.includes(e) ? 'added' : ''].filter(Boolean).join(' ') + chk;
          const [x1, y1] = pos[a], [x2, y2] = pos[b];
          if (a === b) { mk('circle', { cx: x1, cy: y1 - R - 8, r: 9, class: cls + ' sp-loop', 'data-edge': e }, gE); continue; }
          const d = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / d, uy = (y2 - y1) / d;
          mk('line', { x1: x1 + ux * (R + 3), y1: y1 + uy * (R + 3), x2: x2 - ux * (R + 3), y2: y2 - uy * (R + 3), class: cls, 'data-edge': e }, gE);
          mk('circle', { cx: x2 - ux * (R + 7), cy: y2 - uy * (R + 7), r: 4, class: 'sp-head' + (live.has(e) ? '' : ' pending') + (skipped.has(e) ? ' skipped' : '') + (tree.has(e) ? ' tree' : '') + (onPath.has(e) ? ' on-path' : '') + chk }, gE);
        }
        for (const n of Gr.order) {
          const c = f.counts[n] || 0, isCur = f.cur === n;
          const state = f.states[n] || '';
          const cls = ['sp-node', present.has(n) ? '' : 'pending', filled.has(n) ? 'visited' : '', state && !isCur ? `st-${state}` : '', isCur ? 'current' : '', pathNodes.has(n) ? 'on-path' : '', c >= 2 ? 'revisited' : '', isCur && an && f.arrival && c >= 2 ? 'revisit-now' : '', isCur && an && f.rejectedNow ? 'rejected' : '', an && f.newNodes.includes(n) ? 'added' : ''].filter(Boolean).join(' ');
          const [x, y] = pos[n]; const g = mk('g', { class: cls, 'data-node': nodeLabel(n), 'data-visits': c, 'data-state': state, 'data-motion': `node:${nodeLabel(n)}` }, gN);
          mk('circle', { cx: x, cy: y, r: R }, g);
          // anim-4: the visited fill, deepening with each visit (1 → .48, 2 → .66, 3+ → .84); animated, never snapped.
          // Only nodes arrived at are filled: a node still waiting in the frontier, or only marked seen, is not.
          if (filled.has(n)) mk('circle', { cx: x, cy: y, r: R - 2, class: 'sp-fill', 'fill-opacity': fillLevel(c), 'data-fill': nodeLabel(n) }, g);
          const t = mk('text', { x, y: y + R + 14, 'text-anchor': 'middle', class: 'sp-label' }, g); t.textContent = nodeLabel(n);
          if (c >= 2) { const b = mk('text', { x: x + R + 2, y: y - R + 2, class: 'sp-badge' }, g); b.textContent = `×${c}`; }
        }
        // anim-4: the traversal token — one ring on the current node, which TRAVELS between steps (below)
        const gT = mk('g', { class: 'sp-tokens' });
        if (f.cur && pos[f.cur]) mk('circle', { cx: pos[f.cur][0], cy: pos[f.cur][1], r: R + 5, class: 'sp-token', 'data-token': nodeLabel(f.cur) }, gT);
        if (f.present.length > NODE_CAP) {   // S14: run-time cap
          const h = el('p', 'muted'); h.id = 'scratch-graph-head'; overCap(h, Gr.name, f.present.length, NODE_CAP, 'node');
          const keep = $('scratch-dict'); box.replaceChildren(h); if (keep) box.append(keep); return;
        }
        const curTxt = !f.cur ? '' : f.rejected ? ` · at ${nodeLabel(f.cur)} (${visited.has(f.cur) ? 'already seen — ' : ''}skipped)`
          : ` · at ${nodeLabel(f.cur)}${f.counts[f.cur] >= 2 ? ` (visit ${f.counts[f.cur]} — again)` : ''}${f.returned ? ' (back)' : ''}`;
        const pathTxt = f.pathNodes.length > 1 ? ` · path ${f.pathNodes.map(nodeLabel).join(' → ')}` : '';
        const head = el('p', 'muted', `${Gr.name} — ${f.present.length} node${f.present.length === 1 ? '' : 's'}, ${f.edges.length} edge${f.edges.length === 1 ? '' : 's'} · step ${k + 1}${curTxt}${pathTxt}` + (f.cappedFrom ? ' · animations off (400-event cap)' : ''));
        head.id = 'scratch-graph-head';
        const prev = $('scratch-dict');
        box.replaceChildren(head, svg);
        if (f.frontier) box.append(frontierStrip(f.frontier));
        if (prev) box.append(prev);
        graphMotion(Gr, f, pos, svg, k);   // anim-4
      }
      // anim-4: graph motion between two drawn steps, on the shared tokens.
      //  - The token only travels an edge the code took, and only when stepping forward by exactly one step:
      //      edge:a>b — this step walked a>b (a call, or an accepted pop from its discovery parent) and the token was on a;
      //      back:b>a — a return from b to a, where a>b is a tree edge (back up the edge it came down).
      //    Anything else fades out where it was and in where it is now, never drawn between: a walked edge that starts
      //    somewhere else (BFS popping C after finishing B), a rejected pop, a jump, a step back, a node with no edge.
      //    The choice is kept on the token as data-path ('edge:A>B' | 'back:F>D' | 'fade', labels) and data-points
      //    (the token's keyframe positions: 2 for a travel, 0 for a fade).
      //  - Each visited fill animates from its previous level to the new one (appearing from 0 the first time).
      const fillLevel = (c) => Math.min(0.84, 0.3 + 0.18 * Math.max(1, c));
      const graphFilled = (f) => new Set(Object.keys(f.states || {}).filter((n) => f.states[n] === 'done' || (f.states[n] === 'current' && f.counts[n])));
      // the frontier strip under the map: the container's items in order (a queue's front on the left, a stack's top on
      // the right), the item popped on this step as a ghost at the end it left from, items pushed on this step marked
      const FRONT_KIND = { queue: 'queue, next out ←', stack: 'stack, top →', heap: 'heap, smallest out ←' };
      function frontierStrip(F) {
        const sec = el('div', 'sp-frontier'); sec.id = 'scratch-frontier'; sec.dataset.kind = F.kind; sec.dataset.var = F.var;
        const head = el('p', 'muted', `${F.var} — ${FRONT_KIND[F.kind] || F.kind}`); head.id = 'scratch-frontier-head';
        const row = el('div', 'sp-chips');
        const chip = (key, cls) => { const c = el('span', 'sp-chip' + cls, chipText(key)); c.dataset.item = chipText(key); return c; };
        const ghosts = F.popped.map((key) => chip(key, ' popped'));
        if (F.kind !== 'stack') row.append(...ghosts);
        for (const it of F.items) row.append(chip(it.key, it.pushed ? ' pushed' : ''));
        if (F.kind === 'stack') row.append(...ghosts);
        if (!F.items.length && !ghosts.length) row.append(el('span', 'muted', 'empty'));
        sec.append(head, row);
        return sec;
      }
      // a frontier item's chip text: a node's label, or a tuple / list's items with their quotes dropped
      function chipText(key) {
        const p = seqParse(key);
        if (p && p.kind === 'tuple') return `(${p.items.map(nodeLabel).join(', ')})`;
        if (p && p.kind === 'list') return `[${p.items.map(nodeLabel).join(', ')}]`;
        return nodeLabel(key);
      }
      // stepping by events (ev: the event shown now, null when stepping by lines): consecutive events count as adjacent
      function tokenRoute(Gr, f, last, k, ev = null) {
        const a = last.tok, b = f.cur, has = (x, y) => Gr.edgeOrder.some(([p, q]) => p === x && q === y);
        const next = ev != null && last.ev != null ? last.ev === ev - 1 : last.k === k - 1;
        if (!next || f.rejectedNow) return null;
        if (f.walked === `${a}>${b}` && has(a, b)) return `edge:${nodeLabel(a)}>${nodeLabel(b)}`;
        if (f.returned && (f.tree || []).includes(`${b}>${a}`) && has(b, a)) return `back:${nodeLabel(a)}>${nodeLabel(b)}`;
        return null;
      }
      function graphMotion(Gr, f, pos, svg, k) {
        const last = Gr.lastDrawn, dur = motionMs(), easing = motionToken('--motion-ease') || 'ease';
        const levels = {}; for (const n of graphFilled(f)) levels[n] = fillLevel(f.counts[n] || 0);
        const run = window.scratchRun, ev = run && byEvents(run) ? run.evIndex : null;
        Gr.lastDrawn = { tok: f.cur, levels, k, ev };
        if (!last) return;
        const tok = svg.querySelector('.sp-token');
        if (tok && last.tok && last.tok !== f.cur && pos[last.tok]) {
          const route = tokenRoute(Gr, f, last, k, ev), [fx, fy] = pos[f.cur], [ox, oy] = pos[last.tok], away = `translate(${ox - fx}px, ${oy - fy}px)`;
          tok.dataset.path = route || 'fade';
          tok.dataset.points = route ? 2 : 0;
          // the single edge, straight from the old node to this one
          if (dur > 0 && route) tok.animate([{ transform: away }, { transform: 'none' }], { duration: dur, easing, id: 'sp-motion' });
          // no edge the code took between the two: fade out where it was, then in where it is now (sp30)
          else if (dur > 0) tok.animate([{ transform: away, opacity: 1, offset: 0 }, { transform: away, opacity: 0, offset: 0.5 }, { transform: 'none', opacity: 0, offset: 0.5 }, { transform: 'none', opacity: 1, offset: 1 }],
            { duration: dur, easing: 'linear', id: 'sp-motion' });
        }
        if (dur <= 0) return;
        for (const c of svg.querySelectorAll('.sp-fill')) {
          const n = Gr.order.find((m) => nodeLabel(m) === c.dataset.fill), from = (last.levels && last.levels[n]) || 0, to = levels[n];
          if (Math.abs(from - to) > 0.001) c.animate([{ fillOpacity: from }, { fillOpacity: to }], { duration: dur, easing, id: 'sp-motion' });
        }
      }
      // ---- Events: a traversal told as its meaningful moments instead of line by line, read only from the graph
      // frames (arrival, walked, returned, rejectedNow, the frontier's pushes and pops, check) and the decisions —
      // never from variable names; the code's own names and check text appear in the captions. Each event is
      // {k, kind, caption}, k = the step where its picture is complete:
      //   take      — an accepted pop, or a call arriving at a node (a check that led to that call is folded in)
      //   reject    — a pop the code skips (a `continue`)
      //   check-no  — a neighbour check → False, with no push / call of that neighbour after it (check-yes: → True)
      //   add       — a push; consecutive pushes from one node with no check between are one event, and a check
      //               followed by the push of that neighbour is one event at the push
      //   back      — a recursive call returned to its caller
      //   end       — the run's last step
      // Each also lists the node(s) it is about, as labels (nodes). Fewer than two events (only the end): [] — the run
      // steps by lines.
      function buildEvents(run) {
        const G = run.graph; if (!G || !run.steps.length) return [];
        const fr = G.frames, steps = run.steps, decs = run.decisions || [], L = nodeLabel, out = [];
        const fnAt = (k) => { const s = steps[k] && steps[k].scope; return s && s.fn && s.fn !== '<module>' && !s.fn.startsWith('<') ? s.fn : null; };
        const off = (F) => (F.var === F.kind ? `the ${F.kind}` : `the ${F.kind} ${F.var}`), into = (F) => (F.var === F.kind ? `the ${F.kind}` : F.var);
        const list = (xs) => xs.map(L).join(', ');
        const checkText = (c) => `${L(c.src)} checks ${L(c.dst)}: ${c.test} → ${c.value ? 'True' : 'False'}`;
        let check = null, lastAdd = null;   // a check waiting for its consequence; the add event pushes may join
        const flush = () => {
          if (!check) return;
          out.push({ k: check.k, kind: check.value ? 'check-yes' : 'check-no', nodes: [check.dst], caption: `${checkText(check)}${check.value ? '.' : `, so ${L(check.dst)} is skipped.`}` });
          check = null;
        };
        fr.forEach((f, k) => {
          const F = f.frontier, again = f.cur && (f.counts[f.cur] || 0) >= 2 ? ` (visit ${f.counts[f.cur]} — again)` : '';
          if (f.rejectedNow) {
            flush();
            const seen = (f.visited || []).includes(f.cur) ? 'already seen, so it’s skipped' : 'so it’s skipped';
            out.push({ k, kind: 'reject', nodes: [f.cur], caption: F ? `${F.kind === 'stack' ? 'Popped' : 'Took'} ${L(f.cur)} off ${off(F)} — ${seen}.` : `Skipped ${L(f.cur)} — ${seen}.` });
          } else if (f.arrival) {
            const [a, b] = f.walked ? f.walked.split('>') : [null, f.cur], fn = fnAt(k);
            let caption;
            if (F && F.popped.length) caption = `${F.kind === 'stack' ? 'Popped' : 'Took'} ${L(b)} off ${off(F)}${a ? ` (found from ${L(a)})` : ''}${again}.`;
            else if (a) caption = `${fn || 'The code'} moves to ${L(b)} (${L(a)} → ${L(b)})${again}.`;
            else caption = fn ? `${fn} starts at ${L(b)}${again}.` : `Now at ${L(b)}${again}.`;
            if (check && a === check.src && b === check.dst) { caption = `${checkText(check)}, so ${caption[0].toLowerCase()}${caption.slice(1)}`; check = null; }
            flush();
            out.push({ k, kind: 'take', nodes: [f.cur], caption });
          } else if (f.returned) {
            flush();
            const from = k > 0 ? fr[k - 1].cur : null, fn = fnAt(k);
            out.push({ k, kind: 'back', nodes: [f.cur], caption: fn ? `Back in ${fn}(${L(f.cur)})${from ? ` — ${fn}(${L(from)}) finished` : ''}.` : `Back at ${L(f.cur)}.` });
          } else if (F && f.cur) {
            const pushed = F.items.filter((x) => x.pushed && x.node).map((x) => x.node);
            if (pushed.length) {
              if (check && check.src === f.cur && pushed.includes(check.dst)) {
                out.push({ k, kind: 'add', nodes: pushed, caption: `${checkText(check)} — added ${list(pushed)} to ${into(F)}.` });
                check = null; lastAdd = null;
              } else {
                flush();
                if (lastAdd && out[out.length - 1] === lastAdd && lastAdd.src === f.cur) { lastAdd.nodes.push(...pushed); lastAdd.k = k; }
                else { lastAdd = { k, kind: 'add', src: f.cur, nodes: [...pushed] }; out.push(lastAdd); }
                lastAdd.caption = `Added ${list(lastAdd.nodes)} to ${into(F)}.`;
              }
            }
          }
          if (f.check && decs[k]) {
            flush();
            const [src, dst] = f.check.edge.split('>');
            check = { k, src, dst, value: f.check.value, test: decs[k].test };
          }
        });
        flush();
        const events = out.map(({ k, kind, caption, nodes }) => ({ k, kind, caption, nodes: nodes.map(L) }));
        if (!events.length) return [];
        const lastK = steps.length - 1, said = noAddress((run.stdout || '').trim()).split('\n').filter(Boolean);
        const shown = said.slice(-3).join(' · '), clip = shown.length > 120 ? `${shown.slice(0, 117)}…` : shown;
        const end = run.error && run.error.type === 'StepLimit' || run.stopped === 'step_limit' ? 'Stopped at the step limit.'
          : run.error && run.error.type === 'TimeLimit' || run.stopped === 'time_limit' ? 'Stopped at the time limit.'
          : run.error ? `Stopped — ${run.error.type}: ${run.error.message}`
          : clip ? `Finished — printed ${clip}` : 'Finished.';
        if (events[events.length - 1].k === lastK) events[events.length - 1].caption += ` ${end}`;
        else events.push({ k: lastK, kind: 'end', caption: end, nodes: [] });
        return events;
      }
      window.scratchEvents = buildEvents;
      // ---- Dependency graphs (AoC-style "X is defined from Y and Z"): a dict you pick under "Draw as a graph", whose
      // values MENTION other keys of the same dict (inside tuples, lists, strings — any shape). Edges: key → each key its
      // value mentions. The view follows your recursion from the stored stream only (no re-run):
      //   waiting  — a node passed as an argument to a call that is still on the call stack (run.stacks[k]): gray
      //   resolved — that call returned (run.returns[k]); its return value is shown under the node
      //   base     — resolved and its rule mentions no other key: green
      //   reused   — a later call on an already-resolved node that returned without calling on any other node (a cache
      //              hit); a later call that DID recurse again is "again" (recomputed: no memo)
      // Roots are the nodes of the outermost such calls; only what they can reach is drawn, in layers (the root at the
      // top, base cases at the bottom). The rest is listed as not needed.
      const GRAPH_PICK_KEY = 'goat-scratch-graph', DEP_CAP = 600, DEP_SMALL = 20;   // > DEP_SMALL needed nodes: the zoom / pan viewport
      let graphPick = null;
      try { graphPick = localStorage.getItem(GRAPH_PICK_KEY) || null; } catch { /* storage blocked */ }
      function valueTokens(repr) {   // the quoted strings and bare ints anywhere in a value repr, as reprs
        const out = [];
        for (let i = 0; i < repr.length; i++) {
          const c = repr[i];
          if (c === "'" || c === '"') {
            let j = i + 1; for (; j < repr.length; j++) { if (repr[j] === '\\') { j++; continue; } if (repr[j] === c) break; }
            out.push(repr.slice(i, j + 1)); i = j; continue;
          }
          if (/[-0-9]/.test(c) && !/[\w.]/.test(repr[i - 1] || '')) {
            const m = repr.slice(i).match(/^-?[0-9]+(?![\w.])/); if (m) { out.push(m[0]); i += m[0].length - 1; }
          }
        }
        return out;
      }
      // a dict repr → Map(key → value repr), parsed once per distinct repr string (a big unchanged dict repeats every step)
      const dictMapCache = new Map();
      function dictMap(repr) {
        if (typeof repr !== 'string') return null;
        if (dictMapCache.has(repr)) return dictMapCache.get(repr);
        if (dictMapCache.size > 5000) dictMapCache.clear();
        const d = dictLike(repr), m = d ? new Map(d.entries) : null;
        dictMapCache.set(repr, m); return m;
      }
      // the keys of every OTHER dict in scope at a step (`known`, `memo`, …): names your code keeps elsewhere still count
      // as nodes when a rule mentions them (a parent solved while parsing lives in `known`, not in the rules dict)
      function otherKeys(vars, name) {
        const out = new Set();
        for (const [v, repr] of Object.entries(vars || {})) { if (v === name) continue; const m = dictMap(repr); if (m) for (const key of m.keys()) out.add(key); }
        return out;
      }
      // a dict-like repr → Map(key repr → [the node reprs its value mentions]); null otherwise. A node is a key of this
      // dict or of `extra` (other dicts' keys); any other token ('at', 'from', an undefined name) is not.
      function mentionAdjacency(repr, extra) {
        const d = dictMap(repr); if (!d) return null;
        const m = new Map();
        for (const [key, val] of d) m.set(key, [...new Set(valueTokens(val).filter((t) => t !== key && (d.has(t) || (extra && extra.has(t)))))]);
        return m;
      }
      function graphCandidates(run) {   // dicts at the last step whose values mention their own keys or another dict's keys
        const last = run.steps.length ? (run.steps[run.steps.length - 1].after || {}) : {};
        return dictNames(run).filter((n) => { const m = mentionAdjacency(last[n], otherKeys(last, n)); return !!m && [...m.values()].some((v) => v.length); });
      }
      function layeredLayout(nodes, kidsOf, firsts) {   // longest-path layers + one barycenter pass; null on a cycle
        const inSet = new Set(nodes), kids = (n) => (kidsOf.get(n) || []).filter((x) => inSet.has(x));
        const indeg = new Map(nodes.map((n) => [n, 0]));
        for (const n of nodes) for (const c of kids(n)) indeg.set(c, indeg.get(c) + 1);
        const q = nodes.filter((n) => indeg.get(n) === 0), topo = [];
        while (q.length) { const n = q.shift(); topo.push(n); for (const c of kids(n)) { indeg.set(c, indeg.get(c) - 1); if (!indeg.get(c)) q.push(c); } }
        if (topo.length < nodes.length) return null;
        const layer = new Map(nodes.map((n) => [n, 0]));
        for (const n of topo) for (const c of kids(n)) layer.set(c, Math.max(layer.get(c), layer.get(n) + 1));
        const rows = []; for (const n of nodes) (rows[layer.get(n)] = rows[layer.get(n)] || []).push(n);
        const rank = (n) => { const i = firsts.indexOf(n); return i === -1 ? firsts.length + nodes.indexOf(n) : i; };
        const xAt = new Map(), parents = new Map(nodes.map((n) => [n, []])), children = new Map(nodes.map((n) => [n, kids(n)]));
        for (const n of nodes) for (const c of kids(n)) parents.get(c).push(n);
        // barycenter ordering: down (by parents), up (by children), down again — fewer crossings on deep graphs
        const sortRow = (row, nbrs) => {
          const bary = (n) => { const ps = nbrs.get(n).filter((p) => xAt.has(p)); return ps.length ? ps.reduce((s, p) => s + xAt.get(p), 0) / ps.length : null; };
          const key = new Map(row.map((n) => [n, bary(n)]));
          row.sort((a, b) => { const x = key.get(a), y = key.get(b); return x !== null && y !== null && x !== y ? x - y : rank(a) - rank(b); });
          row.forEach((n, i) => xAt.set(n, (i + 0.5) / row.length));
        };
        rows.forEach((row, L) => { if (L === 0) { row.sort((a, b) => rank(a) - rank(b)); row.forEach((n, i) => xAt.set(n, (i + 0.5) / row.length)); } else sortRow(row, parents); });
        if (rows.length > 2) {
          for (let L = rows.length - 2; L >= 0; L--) sortRow(rows[L], children);
          for (let L = 1; L < rows.length; L++) sortRow(rows[L], parents);
        }
        const ROW = 80, W = Math.max(440, Math.max(...rows.map((r) => r.length)) * 96), H = 34 + (rows.length - 1) * ROW + 54, pos = {};
        rows.forEach((row, L) => row.forEach((n) => { pos[n] = [W * xAt.get(n), 30 + L * ROW]; }));
        return { pos, W, H, rows: rows.length };
      }
      // Resolution, two ways:
      //   a values dict — another dict whose keys are nodes and whose values mention no node (`known`, `memo`): a node
      //                   is resolved while it's a key there, with that value (first such dict wins). A call that
      //                   returned while its node isn't there is "returned" (no value): the code came back without
      //                   filling it in.
      //   none          — a node is resolved when its call returns, with the return value (a None return doesn't count).
      function buildDepFrames(run, name) {
        const adjs = run.steps.map((st) => { const a = st.after || {}; return mentionAdjacency(a[name], otherKeys(a, name)); });
        const order = [], union = new Map(), keyed = new Set();
        const addNode = (n) => { if (!union.has(n)) { union.set(n, []); order.push(n); } };
        for (const m of adjs) if (m) for (const [a, outs] of m) {
          addNode(a); keyed.add(a);
          for (const b of outs) { addNode(b); if (!union.get(a).includes(b)) union.get(a).push(b); }
        }
        const isNode = (r) => union.has(r), outDeg = (n) => (union.get(n) || []).length;
        const last = run.steps.length ? (run.steps[run.steps.length - 1].after || {}) : {};
        const valueDicts = dictNames(run).filter((v) => {
          if (v === name) return false;
          const m = dictMap(last[v]); if (!m || ![...m.keys()].some(isNode)) return false;
          return [...m.values()].every((val) => !valueTokens(val).some(isNode));
        });
        const nodeArg = (fr) => { const a = fr && (fr.args || []).find(([, v]) => isNode(v)); return a ? a[1] : null; };
        const model = [], roots = [], hits = new Map(), again = new Map(), stacks = run.stacks || [];
        const byReturn = new Map(), returned = new Set();
        let prevResolved = new Map(), hitTotal = 0, events = 0, capped = false;
        const frames = run.steps.map((st, k) => {
          const S = stacks[k], d = S ? S.depth : 1;
          while (model.length > d) model.pop();   // guard: the returns below normally keep the model in step
          while (model.length < d) {
            const lvl = model.length + 1, n = lvl === 1 ? null : nodeArg(S && S.frames[d - lvl]);
            if (n) { const parent = [...model].reverse().find((r) => r.node); if (parent) parent.child = true; else if (!roots.includes(n)) roots.push(n); }
            // what was true when this call STARTED: a cache hit is a call on a node already resolved by then
            model.push({ node: n, child: false, wasResolved: !!n && (valueDicts.length ? prevResolved.has(n) : byReturn.has(n)), wasReturned: !!n && returned.has(n) });
          }
          const chain = model.filter((r) => r.node).map((r) => r.node);
          const m = adjs[k], hitNow = [], after = st.after || {};
          for (const ret of (run.returns || {})[k] || []) {
            const rec = model.pop(); if (!rec || !rec.node) continue;
            const n = rec.node;
            if (!valueDicts.length && !byReturn.has(n) && ret.value !== 'None') byReturn.set(n, ret.value);
            if (rec.wasReturned && rec.child) again.set(n, (again.get(n) || 0) + 1);   // called again and recursed again
            else if (rec.wasResolved && !rec.child && outDeg(n) > 0) { hits.set(n, (hits.get(n) || 0) + 1); hitTotal += 1; hitNow.push(n); }
            returned.add(n);
          }
          let resolved = byReturn;
          if (valueDicts.length) {
            resolved = new Map();
            for (const v of valueDicts) { const vm = dictMap(after[v]); if (vm) for (const [key, val] of vm) if (isNode(key) && !resolved.has(key)) resolved.set(key, val); }
          }
          const newly = [...resolved.keys()].filter((n) => !prevResolved.has(n));
          prevResolved = new Map(resolved);
          const present = m ? [...new Set([...m.keys(), ...[...m.values()].flat()])] : [];
          const f = { present, edges: m ? [...m].flatMap(([a, outs]) => outs.map((b) => `${a}>${b}`)) : [],
            chain, cur: chain.length ? chain[chain.length - 1] : null, resolved: Object.fromEntries(resolved),
            returned: [...returned].filter((n) => !resolved.has(n) && !model.some((r) => r.node === n)), newly, hitNow,   // still-open calls aren't "returned"
            hits: Object.fromEntries(hits), again: Object.fromEntries(again), hitTotal, animate: false };
          const n = newly.length + hitNow.length;
          if (!capped && events + n <= EVENT_CAP) { events += n; f.animate = n > 0; } else if (n) capped = true;
          f.cappedFrom = capped;
          return f;
        });
        let drawn = order;
        if (roots.length) {   // only what the outermost calls can reach
          const seen = new Set(), todo = [...roots];
          while (todo.length) { const n = todo.pop(); if (seen.has(n)) continue; seen.add(n); todo.push(...(union.get(n) || [])); }
          drawn = order.filter((n) => seen.has(n));
        }
        const unused = roots.length && drawn.length <= DEP_CAP ? order.filter((n) => !drawn.includes(n) && keyed.has(n)) : [];
        const edgeOrder = drawn.flatMap((a) => (union.get(a) || []).filter((b) => drawn.includes(b)).map((b) => [a, b]));
        const layout = drawn.length <= DEP_CAP ? layeredLayout(drawn, union, roots) : null;
        return { name, order: drawn, unused, roots, edgeOrder, union, frames, layout, cyclic: drawn.length <= DEP_CAP && !layout,
          valueDicts, memoDecorator: /@\s*(?:functools\.)?(?:cache|lru_cache)\b/.test(run.code || '') };
      }
      function circleLayout(nodes) {
        const W = 400, H = 340, CX = 200, CY = 160, RAD = 118, pos = {};
        nodes.forEach((n, i) => { const a = -Math.PI / 2 + 2 * Math.PI * i / Math.max(1, nodes.length); pos[n] = [CX + RAD * Math.cos(a), CY + RAD * Math.sin(a)]; });
        return { pos, W, H };
      }
      const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
      function drawDepGraph(k) {
        const run = window.scratchRun; if (!run || !run.dep) return;
        const D = run.dep, f = D.frames[k], box = $('scratch-render'), keep = $('scratch-dict');
        const head = el('p', 'muted'); head.id = 'scratch-dep-head';
        if (D.order.length > DEP_CAP) { overCap(head, D.name, D.order.length, DEP_CAP, 'needed node'); box.replaceChildren(head); if (keep) box.append(keep); return; }
        const L = D.layout || circleLayout(D.order), pos = L.pos, R = 22, NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${L.W} ${L.H}`); svg.setAttribute('class', 'sp-graph sp-graph-live sp-dep');
        svg.id = 'scratch-depgraph'; svg.dataset.step = k; svg.dataset.layout = D.layout ? 'layered' : 'circle';
        const mk = (tag, attrs, parent = svg) => { const n = document.createElementNS(NS, tag); for (const [a, v] of Object.entries(attrs)) n.setAttribute(a, v); parent.append(n); return n; };
        const present = new Set(f.present), live = new Set(f.edges), an = f.animate;
        const onChain = new Set(f.chain.slice(1).map((n, i) => `${f.chain[i]}>${n}`));
        const gE = mk('g', { class: 'sp-edges' }), gN = mk('g', { class: 'sp-nodes' });
        for (const [a, b] of D.edgeOrder) {
          const e = `${a}>${b}`, [x1, y1] = pos[a], [x2, y2] = pos[b];
          const cls = ['sp-edge', live.has(e) ? '' : 'pending', onChain.has(e) ? 'walked' : ''].filter(Boolean).join(' ');
          const dd = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / dd, uy = (y2 - y1) / dd;
          mk('line', { x1: x1 + ux * (R + 3), y1: y1 + uy * (R + 3), x2: x2 - ux * (R + 3), y2: y2 - uy * (R + 3), class: cls, 'data-edge': e }, gE);
          mk('circle', { cx: x2 - ux * (R + 7), cy: y2 - uy * (R + 7), r: 4, class: 'sp-head' + (live.has(e) ? '' : ' pending') }, gE);
        }
        const waiting = new Set(f.chain);
        for (const n of D.order) {
          const done = n in f.resolved, base = done && !(D.union.get(n) || []).length, back = !done && f.returned.includes(n);
          const cls = ['sp-node', present.has(n) ? '' : 'pending', waiting.has(n) && !done && !back ? 'waiting' : '', base ? 'base' : done ? 'resolved' : '', back ? 'returned' : '',
            f.cur === n ? 'current' : '', an && (f.newly.includes(n) || f.hitNow.includes(n)) ? 'added' : ''].filter(Boolean).join(' ');
          const [x, y] = pos[n], g = mk('g', { class: cls, 'data-node': nodeLabel(n), 'data-motion': `dep:${nodeLabel(n)}` }, gN);
          mk('circle', { cx: x, cy: y, r: R }, g);
          const t = mk('text', { x, y: y + 4, 'text-anchor': 'middle', class: 'sp-label sp-in' }, g); t.textContent = clip(nodeLabel(n), 7);
          if (done) { const v = mk('text', { x, y: y + R + 14, 'text-anchor': 'middle', class: 'sp-val', 'data-value': nodeLabel(n) }, g); v.textContent = clip(noAddress(f.resolved[n]), 18); }
          else if (back) { const v = mk('text', { x, y: y + R + 14, 'text-anchor': 'middle', class: 'sp-val sp-noval', 'data-value': nodeLabel(n) }, g); v.textContent = 'no value'; }
          const h = f.hits[n] || 0, ag = f.again[n] || 0;
          if (h) { const b = mk('text', { x: x + R + 2, y: y - R + 2, class: 'sp-hit', 'data-hits': h }, g); b.textContent = `×${h} reused`; }
          else if (ag) { const b = mk('text', { x: x + R + 2, y: y - R + 2, class: 'sp-badge', 'data-again': ag }, g); b.textContent = `×${ag} again`; }
        }
        const gT = mk('g', { class: 'sp-tokens' });
        if (f.cur && pos[f.cur]) mk('circle', { cx: pos[f.cur][0], cy: pos[f.cur][1], r: R + 5, class: 'sp-token', 'data-token': nodeLabel(f.cur) }, gT);
        const lbl = (n) => nodeLabel(n), big = D.order.length > DEP_SMALL;
        const chainTxt = f.chain.length > 6 ? `${[lbl(f.chain[0]), '…', ...f.chain.slice(-3).map(lbl)].join(' → ')}, ${f.chain.length} deep` : f.chain.map(lbl).join(' → ');
        const doing = f.cur ? ` · resolving ${lbl(f.cur)}${f.chain.length > 1 ? ` (waiting: ${chainTxt})` : ''}` : '';
        const nResolved = D.order.filter((n) => n in f.resolved).length;
        head.textContent = `${D.name} — ${plural(f.present.length, 'node')}${D.roots.length ? ` · ${D.order.length} needed` : ''}${big ? ` · ${nResolved} resolved` : ''} · step ${k + 1}${doing}`
          + ` · ${plural(f.hitTotal, 'cache hit')}` + (D.memoDecorator ? ' (@cache hits skip Python, so they don\'t show)' : '')
          + (D.cyclic ? ' · has a cycle, drawn as a circle' : '') + (f.cappedFrom ? ' · animations off (400-event cap)' : '');
        const parts = [head, ...(big ? depViewport(D, svg, pos, f) : [svg])];
        if (D.unused.length) {   // a long list is cut: the first 12, then a count
          const shown = D.unused.slice(0, 12).map(lbl).join(', ') + (D.unused.length > 12 ? ` and ${(D.unused.length - 12).toLocaleString()} more` : '');
          const u = el('p', 'muted sp-dep-unused', `Not needed for ${D.roots.map(lbl).join(', ')}: ${shown}`); u.id = 'scratch-dep-unused'; u.dataset.count = D.unused.length; parts.push(u);
        }
        box.replaceChildren(...parts); if (keep) box.append(keep);
        // the token's move: a call down the edge into the new node, or a return back up the edge it came down
        const pc = k > 0 ? D.frames[k - 1].chain : [], ch = f.chain, pcur = pc[pc.length - 1];
        const walked = ch.length === pc.length + 1 && ch[ch.length - 2] === pcur ? `${pcur}>${f.cur}` : null;
        const back = pc.length === ch.length + 1 && pc[pc.length - 2] === f.cur;
        graphMotion(D, { cur: f.cur, visited: [], counts: {}, walked, returned: back, tree: back ? [`${f.cur}>${pcur}`] : [] }, pos, svg, k);
      }
      // A big graph (> DEP_SMALL needed nodes) sits in a fixed-height viewport: the SVG's viewBox is a window
      // {x, y, w, h} onto the layout, kept on the graph (D.view) so it survives the per-step rebuild. Drag pans, the
      // wheel zooms around the pointer, + / − zoom around the centre, Fit shows it all. Follow (on until you pan or
      // press Fit) centres each step on the node being resolved, at the current zoom.
      const DEP_FOLLOW_ACROSS = 7;   // nodes across the default Follow view
      function depViewport(D, svg, pos, f) {
        const L = D.layout || { W: 400, H: 340 };
        const wrap = el('div', 'sp-dep-view'); wrap.id = 'scratch-depview'; wrap.append(svg);
        const ratio = () => { const old = $('scratch-depview'); return old && old.clientWidth ? old.clientHeight / old.clientWidth : 0.62; };
        const r = ratio();
        if (!D.view) D.view = { w: Math.min(L.W, DEP_FOLLOW_ACROSS * 96), follow: true };
        const V = D.view; V.h = V.w * r;
        const focus = f.cur || D.roots[0] || D.order[0];
        if (V.follow && pos[focus]) { V.x = pos[focus][0] - V.w / 2; V.y = pos[focus][1] - V.h / 2; }
        if (V.x == null) { V.x = 0; V.y = 0; }
        const apply = () => { svg.setAttribute('viewBox', `${V.x} ${V.y} ${V.w} ${V.h}`); svg.dataset.zoom = (L.W / V.w).toFixed(2); followBtn.setAttribute('aria-pressed', String(V.follow)); followBtn.className = 'btn sp-ptr-toggle' + (V.follow ? '' : ' ghost'); };
        const zoom = (factor, cx = V.x + V.w / 2, cy = V.y + V.h / 2) => {
          const w = Math.max(160, Math.min(Math.max(L.W, L.H / r) * 1.1, V.w * factor)), s2 = w / V.w;
          V.x = cx - (cx - V.x) * s2; V.y = cy - (cy - V.y) * s2; V.w = w; V.h = w * r; apply();
        };
        const fit = () => { V.follow = false; const w = Math.max(L.W, L.H / r) * 1.04; V.w = w; V.h = w * r; V.x = (L.W - w) / 2; V.y = (L.H - V.h) / 2; apply(); };
        const btn = (txt, label, fn) => { const b = el('button', 'btn ghost sp-ptr-toggle', txt); b.type = 'button'; b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };
        const followBtn = btn('Follow', 'Follow the node being resolved', () => { V.follow = !V.follow; if (V.follow && pos[focus]) { V.x = pos[focus][0] - V.w / 2; V.y = pos[focus][1] - V.h / 2; } apply(); });
        followBtn.id = 'scratch-dep-follow';
        const bar = el('div', 'sp-dep-tools'); bar.id = 'scratch-dep-tools';
        const zin = btn('+', 'Zoom in', () => zoom(1 / 1.4)), zout = btn('−', 'Zoom out', () => zoom(1.4)), fitB = btn('Fit', 'Show the whole graph', fit);
        zin.id = 'scratch-dep-zin'; zout.id = 'scratch-dep-zout'; fitB.id = 'scratch-dep-fit';
        bar.append(zout, zin, fitB, followBtn, el('span', 'muted', 'drag to pan · wheel to zoom'));
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        const toUnits = (px) => px * V.w / (svg.clientWidth || 1);
        let drag = null;
        svg.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: V.x, vy: V.y, moved: false }; svg.setPointerCapture(e.pointerId); });
        svg.addEventListener('pointermove', (e) => {
          if (!drag) return;
          const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) < 3) return;
          drag.moved = true; V.follow = false; V.x = drag.vx - toUnits(dx); V.y = drag.vy - toUnits(dy); apply();
        });
        const end = () => { drag = null; };
        svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
        svg.addEventListener('wheel', (e) => {
          e.preventDefault();
          const b = svg.getBoundingClientRect(), cx = V.x + (e.clientX - b.left) * V.w / b.width, cy = V.y + (e.clientY - b.top) * V.h / b.height;
          zoom(Math.exp(e.deltaY * 0.0015), cx, cy);
        }, { passive: false });
        apply();
        return [bar, wrap];
      }
      // the picker: lists this run's candidate dicts; the pick is kept by name (this page and later visits)
      function applyDepPick(run) {
        run.depCache = run.depCache || {};
        const name = graphPick && (run.graphCands || []).includes(graphPick) ? graphPick : null;
        run.dep = name ? (run.depCache[name] || (run.depCache[name] = buildDepFrames(run, name))) : null;
        run.dictNames = (run.allDictNames || []).filter((n) => !(run.dep && n === run.dep.name));
        if (run.dict && run.dep && run.dict.name === run.dep.name) run.dict = null;
        if (!run.dict && run.dictNames.length) run.dict = dictFrames(run, run.dictNames[0]);
      }
      function refreshGraphPicker(run) {
        run.graphCands = graphCandidates(run).filter((n) => n !== run.graphOwn);
        const row = $('scratch-graph-pickrow'), sel = $('scratch-graph-pick');
        sel.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: '— pick a dict —' }),
          ...run.graphCands.map((n) => Object.assign(document.createElement('option'), { value: n, textContent: n })));
        sel.value = graphPick && run.graphCands.includes(graphPick) ? graphPick : '';
        row.hidden = !run.graphCands.length;
        applyDepPick(run);
      }
      $('scratch-graph-pick').addEventListener('change', () => {
        graphPick = $('scratch-graph-pick').value || null;
        try { if (graphPick) localStorage.setItem(GRAPH_PICK_KEY, graphPick); else localStorage.removeItem(GRAPH_PICK_KEY); } catch { /* storage blocked */ }
        const run = window.scratchRun; if (!run) return;
        const had = !!run.dep; applyDepPick(run);
        if (had && !run.dep) stageBack();   // the graph goes; the other devices draw over the stage as usual
        landOn(run.current);
      });
      // ---- Scratch S13: the call-stack strip. The worker records the stack at every step (routes.py _stack_recorder:
      // run.stacks[k] = {depth, frames: innermost first}) and the calls that RETURN after step k (run.returns[k],
      // innermost first, with their values). Step k shows the stack as line k runs: the current frame on top and
      // marked; functions returning during this step are listed above it as "↩ returns …" (they're gone next step).
      // Scrubbing back simply shows that step's stack again. Display cap 50 frames, the rest fold into "and N more".
      // A RecursionError gets a plain-language card and the run freezes on its deepest step — never a traceback.
      const STACK_SHOW = 50;
      const timeLimitS = (run) => (run && run.timeLimit) || 1.5;   // routes.py _scratch_time (sent back as time_limit_s)
      // the shim's 2 s kill: one line never finished, so there are no steps to show
      function skippedNote(res) {   // skip_setup: which module lines ran unrecorded
        const sk = res && res.skipped_setup && res.skipped_setup.lines; if (!sk) return '';
        return ` Lines ${sk[0]}${sk[1] !== sk[0] ? `–${sk[1]}` : ''} ran unrecorded (setup) — tick "Record setup too" to step through them.`;
      }
      function stallCard() {
        const card = el('div', 'sp-fixit sp-card-loud'); card.id = 'scratch-stall-card'; card.setAttribute('role', 'alert');
        card.append(el('strong', '', 'Python was still busy on one line after 2 seconds (it never got to the next line), so the run was stopped.'),
          el('p', '', 'Long calculations on one line — like sum(range(10**9)) — can\'t be shown step by step. Your code is still in the editor.'));
        return card;
      }
      const fnName = (fn) => (fn === '<module>' ? 'main program' : fn);
      const callText = (f) => `${fnName(f.fn)}${f.fn === '<module>' ? '' : `(${(f.args || []).map(([a, v]) => `${a}=${noAddress(v)}`).join(', ')})`}`;
      function drawStack(k) {
        const wrap = $('scratch-stackwrap'); wrap.replaceChildren();
        const run = window.scratchRun; if (!run) return;
        if (run.stopped === 'step_limit') {   // S14: the step-cap freeze. It states the fact: a long run stops here too.
          const card = el('div', 'sp-fixit sp-card-loud'); card.setAttribute('role', 'alert');
          if (run.capCalls) {   // the stack was deep and still growing at the cap: say so, recursion-flavoured
            card.id = 'scratch-cap-recursion-card';
            card.append(el('strong', '', `Stopped at the ${run.cap.toLocaleString()}-step limit with ${run.capCalls.toLocaleString()} calls stacked up.`),
              el('p', '', 'If it never stops on its own, check the base case — scrub back to watch the calls pile up.'));
          } else {
            card.id = 'scratch-loop-card';
            card.append(el('strong', '', `Stopped at the ${run.cap.toLocaleString()}-step limit — this could be a loop that never ends, or just a long run.`),
              el('p', '', 'Scrub back to watch it.'));
          }
          if (run.cap < MAX_CAP) {
            const more = el('button', 'btn ghost', `Run with ${MAX_CAP.toLocaleString()} steps`); more.type = 'button'; more.id = 'scratch-more-steps';
            more.addEventListener('click', () => runAgain({ code: run.code, cap: MAX_CAP }));
            card.append(more);
          }
          wrap.append(card);
        }
        if (run.stopped === 'time_limit') {   // slow-but-stepping code: the worker stopped it itself and kept its steps
          const card = el('div', 'sp-fixit sp-card-loud'); card.id = 'scratch-time-card'; card.setAttribute('role', 'alert');
          card.append(el('strong', '', `Stopped after ${timeLimitS(run)} seconds at step ${run.steps.length.toLocaleString()} — scrub back to watch.`),
            el('p', '', 'Each step here is slow, so the run hit the time limit before it finished.'));
          wrap.append(card);
        }
        if (run.recursion) {
          const card = el('div', 'sp-fixit sp-card-loud'); card.id = 'scratch-recursion-card'; card.setAttribute('role', 'alert');
          card.append(el('strong', '', `Python stopped the run: ${(run.recursion.depth - 1).toLocaleString()} calls deep, past its recursion limit.`),
            el('p', '', 'Usually the base case is missing or never reached.'));
          wrap.append(card);
        }
        if (!run.stacks || !run.stackUsed) return;   // no function was ever called: no strip
        const st = run.stacks[k]; if (!st) return;
        const sec = el('div', 'sp-stack'); sec.id = 'scratch-callstack'; sec.dataset.depth = st.depth;
        sec.append(el('p', 'muted', `Call stack — ${st.depth} frame${st.depth === 1 ? '' : 's'} · step ${k + 1}`));
        const list = el('ol', 'sp-frames'); list.id = 'scratch-frames';
        const last = k === run.steps.length - 1;
        const rets = (last && (run.error || run.stopped)) ? [] : ((run.returns || {})[String(k)] || []);
        for (const r of rets) { const li = el('li', 'sp-frame returning'); li.dataset.fn = r.fn; li.append(el('span', 'sp-fn', '↩ ' + callText(r)), el('span', 'sp-fline', `returns ${noAddress(r.value)}`)); list.append(li); }
        st.frames.slice(0, STACK_SHOW).forEach((f, i) => {
          const li = el('li', 'sp-frame' + (i === 0 ? ' current' : '')); li.dataset.fn = f.fn; li.dataset.line = f.line;
          li.append(el('span', 'sp-fn', callText(f)), el('span', 'sp-fline', `line ${f.line}`)); list.append(li);
        });
        sec.append(list);
        if (st.depth > STACK_SHOW) { const more = el('p', 'muted sp-more', `… and ${(st.depth - STACK_SHOW).toLocaleString()} more frame${st.depth - STACK_SHOW === 1 ? '' : 's'} below`); more.id = 'scratch-stack-more'; sec.append(more); }
        wrap.append(sec);
      }
      // ---- anim-1: the motion foundation. Every device draws a fresh frame from the stream (stream first, renderer
      // second); this layer makes the CHANGE between two frames move instead of jump. Before a step is drawn, every
      // keyed element (data-motion="box:3", "ptr:left", "band:0", "card:'tea'", "node:depot") has its box measured;
      // after the new frame is drawn, each key that still exists is animated FROM its old box TO its new one (FLIP):
      // translate for position, scale for size (the band stretching), on the shared tokens --motion-dur /
      // --motion-ease (style.css). Manual steps, scrubbing and Play all go through showStep, so they all move the
      // same way. An in-flight move is measured where it is, so a fast scrub or Play continues smoothly. With
      // prefers-reduced-motion the token is 0ms and nothing animates — state changes are instant.
      const motionToken = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const motionMs = () => { const v = motionToken('--motion-dur'); return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : 0; };
      function motionSnapshot() {
        const m = new Map();
        for (const n of document.querySelectorAll('#scratch-render [data-motion]')) m.set(n.dataset.motion, n.getBoundingClientRect());
        return m;
      }
      function motionPlay(first) {
        const dur = Math.min(motionMs(), playing() ? stepMs() : Infinity);   // a fast Play never queues moves behind it
        if (!first || !first.size || dur <= 0) return;
        const easing = motionToken('--motion-ease') || 'ease';
        const moves = new Map();
        for (const n of document.querySelectorAll('#scratch-render [data-motion]')) {
          const f = first.get(n.dataset.motion); if (!f) continue;   // new this step: its own entrance (anim-3)
          const l = n.getBoundingClientRect(); if (!l.width || !l.height) continue;
          // only elements that opt in (the band) tween their SIZE; everything else only moves — a box that changes
          // width because a pointer label widened it must not squash its children
          const sized = n.dataset.motionSize === '1';
          moves.set(n, { dx: f.left - l.left, dy: f.top - l.top, sx: sized ? f.width / l.width : 1, sy: sized ? f.height / l.height : 1 });
        }
        for (const [n, m] of moves) {
          // nested keyed elements (a pointer inside a box that also moves): the ancestor's move already carries the
          // child, so the child only animates its own part. Same duration + easing, so the sum is exact at every frame.
          let p = n.parentElement;
          while (p && p.id !== 'scratch-render' && !moves.has(p)) p = p.parentElement;
          const up = p && moves.get(p), ux = up ? up.dx : 0, uy = up ? up.dy : 0;
          const dx = m.dx - ux, dy = m.dy - uy;
          if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(m.sx - 1) < 0.01 && Math.abs(m.sy - 1) < 0.01) continue;
          const T = (x, y) => `translate(${x}px, ${y}px) scale(${m.sx}, ${m.sy})`;
          let frames = [{ transform: T(dx, dy), transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }];
          // anim-2: a pointer whose move crosses a wrapped line travels ALONG the row — to the end of its old line, then
          // in from the start of the new line — instead of cutting diagonally across the boxes. Offsets are split by
          // distance so the speed is even; the ancestor's share is subtracted at each keyframe (it is linear in progress).
          const row = /^(ptr|val):/.test(n.dataset.motion) && n.closest('.sp-cells');   // anim-3: value tiles travel along the row too
          if (row && Math.abs(m.dy) > 4) {
            const R = row.getBoundingClientRect(), l = n.getBoundingClientRect(), w = l.width, down = m.dy < 0;   // old line above the new one
            const oldX = l.left + m.dx;
            const exitX = down ? R.right - w : R.left, entryX = down ? R.left : R.right - w;
            const d1 = Math.abs(exitX - oldX), d2 = Math.abs(l.left - entryX), o = d1 + d2 > 0 ? d1 / (d1 + d2) : 0.5;
            const K = (x, y, off) => ({ transform: T(x - ux * (1 - off), y - uy * (1 - off)), transformOrigin: '0 0', offset: off });
            frames = [K(m.dx, m.dy, 0), K(exitX - l.left, m.dy, o), K(entryX - l.left, 0, o), K(0, 0, 1)];
          }
          n.animate(frames, { duration: dur, easing, id: 'sp-motion' });
        }
      }
      // sp24: the Output panel — what the program has PRINTED up to this step (each step carries the run's stdout so
      // far), shown like the Variables panel: it grows as you step and scrub. Nothing printed yet → a quiet line.
      // The S8 rule applies (an object's address is stripped). Shown only while a run is loaded.
      function drawOutput(k) {
        const run = window.scratchRun, st = run && run.steps[k], sec = $('scratch-output');
        if (!run || !st) { sec.hidden = true; return; }
        // the last step shows the run's whole output: a print on the final line (e.g. print(f(...)) after a recursion)
        // only lands in run.stdout, after the last traced line event
        const text = noAddress((k === run.steps.length - 1 ? run.stdout : st.stdout) || '');
        sec.hidden = false; $('scratch-stdout').textContent = text.replace(/\n$/, '');
        $('scratch-stdout').hidden = !text; $('scratch-stdout-empty').hidden = !!text;
      }
      // ---- Which way each check went, from the code's checks (routes.py _branches: if / elif / while lines with their
      // body / else lines) and the steps only. A step on a check's line is followed, in the same frame (stacks[k].depth;
      // deeper steps are calls the test made), by a step inside the check's body → True; by any other step of that frame,
      // or by the frame returning to its caller → False. No decision for: a step that calls (its resume step decides),
      // a test that raised (the step's error, a jump into an `except` around the check, or the frame left without a
      // resume) and a one-line check (its body shares the test's line, so the steps can't tell). The run's last step
      // with no error is False: the program ended there, so the body never ran (a step-limit stop carries an error).
      // → [{line, test, value} | null] per step.
      function decisionsFor(steps, branches, stacks) {
        const at = new Map((branches || []).map((b) => [b.line, b]));
        const inSpan = (s, line) => !!s && line >= s[0] && line <= s[1];
        const depth = stacks && stacks.length === (steps || []).length ? (i) => stacks[i].depth : null;
        return (steps || []).map((st, k) => {
          const b = at.get(st.line);
          if (!b || !b.body || st.calls || st.error || b.body[0] === b.line) return null;
          let j = k + 1;
          if (depth) while (j < steps.length && depth(j) > depth(k)) j++;
          const nx = steps[j]; if (!nx) return j === k + 1 ? { line: b.line, test: b.test, value: false } : null;
          const left = depth ? depth(j) < depth(k) : !!nx.resume;   // the frame returned (or raised) to its caller
          if (left && !nx.resume) return null;
          if (!left && (b.handlers || []).some((h) => inSpan(h, nx.line))) return null;
          return { line: b.line, test: b.test, value: !left && inSpan(b.body, nx.line) };
        });
      }
      window.scratchDecisions = decisionsFor;
      const VAL_CLIP = 300, openVals = new Set();   // variables the user expanded ("show all"), kept across steps
      function showStep(k) {
        const run = window.scratchRun, body = $('scratch-vars-body');
        if (!run || !run.steps.length) { body.replaceChildren(el('p', 'muted', run && run.error ? 'No step ran.' : 'Nothing ran.')); return; }
        k = Math.max(0, Math.min(run.steps.length - 1, k));
        const st = run.steps[k]; run.current = k; run.evIndex = eventAt(run, k);
        const isErr = run.errorStep && run.errorStep.index === k, dec = run.decisions ? run.decisions[k] : null;
        markLine(st.line, isErr ? 'stop' : 'cur', dec ? dec.value : null);
        // Scratch S8: the variables panel — the lesson execute panel's markup and rule (app.js watchValue/codePanel):
        // a .vars table, one row per variable in scope after this step, and "changed" = before !== after for this
        // step (a variable new at this step counts as changed). The C2 var-flash (style.css MOTION block,
        // `.vars tr.changed td:last-child`) replays because the rows are rebuilt every step.
        // Inside a function (st.scope.fn isn't "<module>") the rows split in two groups: the function's own locals,
        // then the globals — a global hidden by a local of the same name (st.scope.shadowed) shows there with its
        // real value. Module-level steps keep the single table.
        const vars = st.after || st.before || {}, before = st.before || {}, names = Object.keys(vars);
        const scope = st.scope && st.scope.fn !== '<module>' ? st.scope : null;
        const row = (n, val, changed) => {
          const tr = el('tr', changed ? 'sp-var changed' : 'sp-var'); tr.dataset.name = n;
          const full = noAddress(val), v = el('td', 'sp-var-val'); v.dataset.var = n;
          if (full.length > VAL_CLIP && !openVals.has(n)) {   // a big value (a pasted input): clipped, with "show all"
            const more = el('button', 'link sp-showall', `… (${full.length.toLocaleString()} chars) · show all`); more.type = 'button';
            more.addEventListener('click', () => { openVals.add(n); showStep(run.current); });
            v.append(full.slice(0, VAL_CLIP), more); v.dataset.clipped = String(full.length);
          } else v.textContent = full;
          tr.append(el('td', 'sp-var-name', n), v); return tr;
        };
        const list = el('div', 'vars sp-vars');
        if (!scope) {
          const table = el('table'); table.id = 'scratch-varlist';
          for (const n of names) table.append(row(n, vars[n], before[n] !== vars[n]));
          list.append(table);
        } else {
          const locals = new Set(scope.locals || []);
          const mine = names.filter((n) => locals.has(n)).map((n) => [n, vars[n], before[n] !== vars[n]]);
          const globals = [...names.filter((n) => !locals.has(n)).map((n) => [n, vars[n], before[n] !== vars[n]]),
            ...Object.entries(scope.shadowed || {}).map(([n, val]) => [n, val, false])];
          for (const [title, kind, rows] of [[`in ${scope.fn}()`, 'local', mine], ['global', 'global', globals]]) {
            if (!rows.length) continue;
            const p = el('p', 'muted', title); p.dataset.group = kind;
            const table = el('table'); table.dataset.group = kind;
            if (!list.children.length) table.id = 'scratch-varlist';
            for (const r of rows) table.append(row(...r));
            list.append(p, table);
          }
        }
        // a line that calls a function is two steps: "line N calls fn" as the call starts, "line N finishes" once it completes
        const callee = st.calls && run.steps[k + 1] && run.steps[k + 1].scope ? run.steps[k + 1].scope.fn : null;
        const what = st.resume ? `line ${st.line} finishes` : st.calls ? `line ${st.line} calls ${callee && !callee.startsWith('<') ? callee : 'a function'}` : `line ${st.line}`;
        const head = `Step ${k + 1} of ${run.steps.length} · ${what}` + (isErr ? (run.recursion ? ' · the calls piled up too deep here' : ` · ${run.errorStep.kind} here`) : '') + (k === run.steps.length - 1 && run.stopped === 'step_limit' ? ' · stopped at the step limit' : '') + (k === run.steps.length - 1 && run.stopped === 'time_limit' ? ' · stopped at the time limit' : '');
        // a check: the line's part of the header is the Decision note, "line 10: nxt not in seen → False" — on the
        // header's own line, so stepping on and off a check never moves the table below
        const headP = el('p', 'muted', dec ? `Step ${k + 1} of ${run.steps.length} · ` : head);
        if (dec) {
          const d = el('span', 'sp-decision', `line ${dec.line}: ${dec.test} `); d.id = 'scratch-decision'; d.title = 'Decision'; d.dataset.value = String(dec.value);
          d.append(el('span', dec.value ? 'sp-dec-yes' : 'sp-dec-no', dec.value ? '→ True' : '→ False'));
          headP.append(d);
        }
        body.replaceChildren(headP, names.length ? list : el('p', 'muted', 'No variables yet.'));
        const motionFirst = motionSnapshot();   // anim-1: measure before the new frame
        if (run.dep) drawDepGraph(k);   // a picked dependency graph takes the stage
        else { drawList(k); drawGraph(k); }  // S12
        drawDict(k);   // S11
        drawStack(k);  // S13
        drawOutput(k); // sp24
        motionPlay(motionFirst);   // anim-1: move from the old frame to the new one
        showNav(run, k);
      }
      // ---- Step by Events | Lines. A graph traversal with events (buildEvents) steps event to event by default:
      // Step, ← →, Home/End, the scrubber and Play all move by events, each showing its event's step k. By lines,
      // everything moves line by line as before and the caption quietly names the latest event so far.
      let stepBy = 'events';
      const hasEvents = (r) => !!(r && r.events && r.events.length && r.graph && !r.dep);
      const byEvents = (r) => hasEvents(r) && stepBy === 'events';
      const EVENT_PACE = 2.5;   // Play waits this many lines' time per event
      function eventAt(r, k) {   // the latest event at or before step k, or -1
        let i = -1; if (r && r.events) r.events.forEach((e, j) => { if (e.k <= k) i = j; });
        return i;
      }
      const curPos = (r) => (byEvents(r) ? r.evIndex : r.current);
      const lastPos = (r) => (byEvents(r) ? r.events.length - 1 : r.steps.length - 1);
      function goPos(i) {
        const r = window.scratchRun; if (!r || !r.steps.length) return;
        if (byEvents(r)) showStep(r.events[Math.max(0, Math.min(r.events.length - 1, i))].k);
        else showStep(i);
      }
      function landOn(k) {   // step k, or by events the latest event at or before it (the first event when none)
        const r = window.scratchRun; if (!r) return;
        if (byEvents(r)) goPos(Math.max(0, eventAt(r, k))); else showStep(k);
      }
      function showNav(run, k) {
        const evs = hasEvents(run), byEv = byEvents(run), i = run.evIndex, scrub = $('scratch-scrub');
        $('scratch-stepby').hidden = !evs;
        $('step-events').setAttribute('aria-checked', String(stepBy === 'events')); $('step-lines').setAttribute('aria-checked', String(stepBy !== 'events'));
        if (byEv) {
          scrub.max = String(run.events.length - 1); scrub.value = String(Math.max(0, i)); scrub.setAttribute('aria-label', 'Jump to event');
          $('scratch-stepno').textContent = `Event ${i + 1} of ${run.events.length} · line ${run.steps[k].line}`;
          $('ctl-back').disabled = i <= 0; $('ctl-fwd').disabled = i >= run.events.length - 1;
        } else {
          scrub.max = String(run.steps.length - 1); scrub.value = String(k); scrub.setAttribute('aria-label', 'Jump to step');
          $('scratch-stepno').textContent = `${k + 1} / ${run.steps.length}`;
          $('ctl-back').disabled = k === 0; $('ctl-fwd').disabled = k === run.steps.length - 1;
        }
        const cap = $('scratch-caption'), e = evs && i >= 0 ? run.events[i] : null;
        cap.hidden = !e; cap.textContent = e ? e.caption : '';
        cap.classList.toggle('quiet', !byEv);
        if (e) { cap.dataset.kind = e.kind; cap.dataset.event = String(i); } else { delete cap.dataset.kind; delete cap.dataset.event; }
      }
      function setStepBy(mode) {
        const r = window.scratchRun; if (stepBy === mode) return;
        stepBy = mode; pause();
        if (r && r.steps.length) landOn(r.current);
      }
      $('step-events').addEventListener('click', () => setStepBy('events'));
      $('step-lines').addEventListener('click', () => setStepBy('lines'));
      const playing = () => timer !== null;
      function pause() { if (timer !== null) { clearTimeout(timer); timer = null; } $('ctl-play').textContent = 'Play'; }
      // one timeout per step, each at the current speed
      const waitMs = () => stepMs() * (byEvents(window.scratchRun) ? EVENT_PACE : 1);
      function tick() {
        const r = window.scratchRun; if (!r || curPos(r) >= lastPos(r)) { pause(); return; }
        goPos(curPos(r) + 1);
        if (timer !== null) timer = setTimeout(tick, waitMs());
      }
      function play() {
        const run = window.scratchRun; if (!run || !run.steps.length) return;
        if (curPos(run) >= lastPos(run)) goPos(0);   // Play at the end starts over
        $('ctl-play').textContent = 'Pause';
        timer = setTimeout(tick, waitMs());
      }
      speedSel.addEventListener('change', () => {
        try { localStorage.setItem(SPEED_KEY, speedSel.value); } catch { /* storage blocked */ }
        if (playing()) { clearTimeout(timer); timer = setTimeout(tick, waitMs()); }   // takes effect now, not after the old wait
      });
      function clearRunView() {
        pause(); window.scratchRun = null; markLine(null); markStale();
        $('scratch-scrubber').hidden = true; $('ctl-back').disabled = false; $('ctl-fwd').disabled = false;
        $('scratch-stepby').hidden = true; $('scratch-caption').hidden = true; $('scratch-caption').textContent = '';
        $('scratch-vars-body').replaceChildren(el('p', 'muted', 'Run your code to see every variable, step by step.'));
        $('scratch-stackwrap').replaceChildren();   // S13
        $('scratch-output').hidden = true; $('scratch-stdout').textContent = '';   // sp24: no stale output after Stop / Edit / a new Run
        $('scratch-graph-pickrow').hidden = true; $('scratch-detect').hidden = true;
        stageBack();
      }
      function stageBack() {
        if (lastShown) render(lastShown);   // S9: the stage goes back to the pasted structure (never touches the editor)
        else { const p = el('p', 'muted', 'Your structure will appear here.'); p.id = 'scratch-empty'; $('scratch-render').replaceChildren(p); }   // no paste: never the last run's device
      }
      // Wide layout: after a Run, bring the stage to the top of the window (the code column is sticky and stays put),
      // so the structure, the Variables below it, the current line and the controls are all in view while stepping.
      // Stepping itself never scrolls the page.
      function revealStage() {
        const right = document.querySelector('.sp-right');
        if (!window.matchMedia('(min-width: 1000px)').matches) { right.style.minHeight = ''; return; }
        // room below, so a step that shortens the page can't pull the scroll position back
        right.style.minHeight = `${$('scratch-stage').getBoundingClientRect().top - right.getBoundingClientRect().top + window.innerHeight}px`;
        const top = $('scratch-stage').getBoundingClientRect().top;
        if (top < 0 || top > 40) window.scrollBy(0, top - 12);
      }
      // sp18: the first top-level `name = [` / `name = '` / `name = "` line in the code — the worker's first guess
      function staticGuess(code) { const m = code.match(/^([A-Za-z_]\w*)\s*=\s*(?:\[|'|"|[rbuRBU]?"|[rbuRBU]?')/m); return m ? m[1] : null; }
      // sp18: the first variable the trace binds, at the top level (call depth 1), to a str or list value
      // sp29 (fix F5): names bound ONLY as iteration variables (for-loop or comprehension targets) are never promoted —
      // a loop variable holding one key / one character is not a structure. A name that is also bound by a plain
      // assignment somewhere (`name = …`, `name += …`, or as an unpacking target) can still be promoted.
      function iterationOnly(code) {
        const targets = new Set(), assigned = new Set();
        for (const m of code.matchAll(/\bfor\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+in\b/g)) m[1].split(',').forEach((n) => targets.add(n.trim()));
        for (const m of code.matchAll(/^[ \t]*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*(?:[-+*/%&|^@]|\/\/|\*\*|<<|>>)?=(?!=)/gm)) m[1].split(',').forEach((n) => assigned.add(n.trim()));
        return new Set([...targets].filter((n) => !assigned.has(n)));
      }
      // A list, str, tuple or deque wins; with none of those, the first set (a BFS's `seen` never beats its deque).
      function promote(res, code) {
        const skip = iterationOnly(code || '');
        for (const fits of [(rep) => seqItems(rep) !== null, (rep) => setItems(rep) !== null]) {
          const seen = new Set();
          for (let k = 0; k < (res.steps || []).length; k++) {
            if (res.stacks && res.stacks[k] && res.stacks[k].depth > 1) continue;
            for (const [name, rep] of Object.entries(res.steps[k].after || {})) {
              if (seen.has(name)) continue; seen.add(name);
              if (skip.has(name)) continue;   // sp29
              if (fits(rep)) return name;
            }
          }
        }
        return null;
      }
      // the trace binds `name` at the top level (call depth 1) at some step
      function boundAtTop(res, name) {
        return (res.steps || []).some((st, k) => !(res.stacks && res.stacks[k] && res.stacks[k].depth > 1) && Object.prototype.hasOwnProperty.call(st.after || {}, name));
      }
      // Graph detection (Auto, and which dict pinned Graph draws): a variable that at some step holds a dict (or
      // defaultdict, …) whose values are all lists / sets / tuples, with at least half of all their items being keys
      // of that same dict — an adjacency list — AND that the code looks up by a variable key or loops over
      // (routes.py _name_usage: `adj[node]`, `for nxt in adj[node]`). Most loops, then most lookups, wins. The
      // variable's name never decides.
      const adjCache = new Map();
      function adjacencyLike(repr) {
        if (typeof repr !== 'string' || !/^\s*(?:\{|defaultdict\(|OrderedDict\()/.test(repr)) return false;
        if (adjCache.has(repr)) return adjCache.get(repr);
        if (adjCache.size > 5000) adjCache.clear();
        const d = dictLike(repr);
        let ok = !!d && d.entries.length > 0, items = 0, keyItems = 0;
        if (ok) {
          const keys = new Set(d.entries.map(([k]) => k));
          for (const [, v] of d.entries) {
            const t = v.trim(), its = topItems(t) || tupleItems(t) || setItems(t);
            if (!its) { ok = false; break; }
            items += its.length; keyItems += its.filter((x) => keys.has(x)).length;
          }
          ok = ok && items > 0 && keyItems * 2 >= items;
        }
        adjCache.set(repr, ok); return ok;
      }
      function graphNamesByUse(res) {
        const usage = res.usage || {}, steps = res.steps || [];
        const score = (n) => [usage[n].looped || 0, usage[n].subscripted || 0];
        return Object.keys(usage).filter((n) => (usage[n].looped || usage[n].subscripted) && steps.some((st) => adjacencyLike((st.after || {})[n])))
          .sort((a, b) => { const [la, sa] = score(a), [lb, sb] = score(b); return (lb + sb) - (la + sa) || lb - la; });
      }
      // a first guess at the graph from the code's shape (`for x in NAME[` / `for x in sorted(NAME[`), so a typical
      // traversal is traced once; the trace still decides (graphNamesByUse)
      function loopGuess(code) { const m = code.match(/\bfor\s+[\w\s,()]+?\s+in\s+(?:\w+\()?([A-Za-z_]\w*)\[/); return m ? m[1] : null; }
      // Auto: the stage header names what was drawn and why
      function showDetected(run, structure, usage, pastedUsed) {
        const box = $('scratch-detect'); box.hidden = true;
        if (current() !== 'auto' || !structure) return;
        let what = null, why = null;
        if (run.graph) {
          const u = usage[structure];
          what = 'a graph';
          why = pastedUsed ? 'the graph you pasted' : u && u.looped ? `your code loops over ${u.example || `${structure}[…]`}`
            : u && u.subscripted ? `your code looks up ${u.example || `${structure}[…]`}` : null;
        } else if (run.list) {
          const f = run.list.frames.find((x) => x.values || x.rows) || {};
          const kind = f.rows ? 'grid' : f.kind === 'str' ? 'string' : f.kind || 'list';
          what = `a ${kind}`;
          why = pastedUsed ? 'the input you pasted' : `the first ${kind} your code sets up`;
        }
        if (!what) return;
        $('scratch-detect-text').textContent = `Showing ${structure} as ${what}${why ? ` — ${why}` : ''}`;
        box.hidden = false;
      }
      $('scratch-detect-change').addEventListener('click', () => {
        const on = types.find((b) => b.getAttribute('aria-checked') === 'true') || types[0];
        $('scratch-types').scrollIntoView({ block: 'nearest' }); on.focus();
      });
      // opts (the step-cap card's "Run with 10,000 steps"): {code, cap}; Run itself uses the editor and the 1,000 cap
      async function run(opts = {}) {
        const code = opts.code ?? $('scratch-code').value, cap = opts.cap || STEP_CAP;
        if (!code.trim()) { status('Write some code first — or paste an input above to start from its definition.'); return; }
        clearRunView();
        const token = ++runToken;
        $('ctl-run').disabled = true;
        const info = () => window.goatShimInfo;
        status(info() && info().ready ? 'Running…' : 'Starting Python (first run only, a few seconds)…');
        let go;
        try { go = await shim(); } catch { $('ctl-run').disabled = false; status('Run works in the web build of GOAT Mode for now — this Mac app build has no in-browser Python.'); return; }
        try {
          if (!info().ready) { status('Starting Python (first run only, a few seconds)…'); await info().booted; }
          if (token !== runToken) return;   // Stopped while Python started
          status('Running…');
          // sp18: the stage structure. Pasted input wins (List / String / Graph, by the picked type) if the run uses it. With no pasted
          // structure (List / String / Dict types), the FIRST top-level variable the trace binds to a str or list is
          // promoted (andrew's `s = "…"` + l/r loop). The worker needs the name up front for its static index users,
          // so the first request uses a guess from the code text (the first top-level `name = [ / ' / "` line); if the
          // trace then promotes a different name, the same code is traced once more with that name.
          // Auto: the pasted input (any type) is the program's input; Graph detection first, then the list / string
          // promotion. A pinned type keeps its own rules, except that Graph draws the detected graph (by use, never by
          // name) and falls back to the pasted name.
          const ty = current(), auto = ty === 'auto', pastedType = lastShown && (auto || lastShown.type === ty) ? lastShown.type : null;
          const pasted = pastedType === 'list' || pastedType === 'string' || pastedType === 'graph' ? lastShown.name : null;
          const textIn = ty === 'text' || (auto && pastedType === 'text');
          // Text: the pasted text is the program's input, not a structure to draw — no list/string device (dicts and the graph picker still work)
          const guess = ty === 'text' ? null : pasted || (ty === 'graph' ? 'graph' : (auto && loopGuess(code)) || (textIn ? null : staticGuess(code)));
          const ask = async (name) => {
            inFlight += 1;
            try { const rr = await go('api/scratch-trace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ code, pack: true }, textIn && !recBox.checked ? { skip_setup: true } : {}, name ? { structure: name } : {}, cap !== STEP_CAP ? { max_steps: cap } : {})) }); return [rr, await rr.json()]; }
            finally { inFlight -= 1; }
          };
          let [r, res] = await ask(guess), structure = guess, asGraph = false;
          // the pasted name is used only if the run binds it at the top level; code that renames it (`arr = [...]`)
          // gets the promoted variable instead, and code that uses neither gets an empty stage, never the stale paste
          const usesPasted = !!pasted && r.ok && boundAtTop(res, pasted);
          if (r.ok && (auto || ty === 'graph')) {
            const g = graphNamesByUse(res)[0] || (ty === 'graph' ? guess : auto && usesPasted && pastedType === 'graph' ? pasted : null);
            if (g) {
              if (g !== guess) [r, res] = await ask(g);
              structure = g; asGraph = true;
            }
          }
          if (r.ok && !asGraph && !usesPasted && ty !== 'graph' && !textIn) {
            const promoted = promote(res, code);
            if (promoted && promoted !== structure) { [r, res] = await ask(promoted); }
            structure = promoted || pasted;
          } else if (!asGraph && auto && textIn) structure = null;
          if (token !== runToken) return;                      // Stop (or a newer Run) took over while this ran
          if (!r.ok) { status(`The run couldn't start: ${res.error || r.status}`); return; }
          const err = res.error || null;
          const errStep = err && err.type !== 'StepLimit' && err.type !== 'TimeLimit' && res.steps.length ? res.steps.length - 1 : null;
          window.scratchRun = { code, steps: res.steps, stdout: res.stdout, error: err, stopped: res.stopped || null, timeout: !!res.timeout, cap, current: 0,
            errorStep: errStep == null ? null : { index: errStep, line: err.line ?? res.steps[errStep].line, kind: err.type, message: err.message, variables: res.steps[errStep].after || res.steps[errStep].before || {} } };
          const n = res.steps.length;
          window.scratchRun.timeLimit = res.time_limit_s || null; openVals.clear();
          window.scratchRun.stacks = res.stacks || null; window.scratchRun.returns = res.returns || {};   // S13
          window.scratchRun.stackUsed = !!(res.stacks && res.stacks.some((x) => x.depth > 1));
          window.scratchRun.branches = res.branches || [];
          window.scratchRun.decisions = decisionsFor(res.steps, window.scratchRun.branches, res.stacks);
          if (err && err.type === 'RecursionError' && res.stacks && n) {
            const deepest = res.stacks.reduce((m, x, i) => (x.depth > res.stacks[m].depth ? i : m), 0);
            window.scratchRun.recursion = { depth: res.stacks[deepest].depth, step: deepest };
          }
          // At the step cap, a deep stack that is still growing (deeper than at the run's midpoint) reads as recursion
          const capStack = res.stopped === 'step_limit' && res.stacks && n ? res.stacks[n - 1] : null;
          if (capStack && capStack.depth >= 50 && capStack.depth > res.stacks[Math.floor((n - 1) / 2)].depth) window.scratchRun.capCalls = capStack.depth - 1;   // calls: the main program's frame is not one
          // S9: the list device runs for the List type, on the pasted list's name (S4 contract: nums)
          // S11: the dict device draws the first dict-like variable at the last step (null when none); a picker switches
          // between them. The graph device's own graph is not one of them.
          window.scratchRun.dictNames = dictNames(window.scratchRun).filter((nm) => !(asGraph && nm === structure));
          window.scratchRun.dict = window.scratchRun.dictNames.length ? dictFrames(window.scratchRun, window.scratchRun.dictNames[0]) : null;
          window.scratchRun.allDictNames = window.scratchRun.dictNames;
          window.scratchRun.graphOwn = asGraph ? structure : null;   // already drawn by the Graph device
          refreshGraphPicker(window.scratchRun);   // "Draw as a graph": a dict whose values mention its own keys
          window.scratchRun.shownAs = asGraph ? 'graph' : ty === 'string' ? 'string' : null;
          if (asGraph) {   // S12: the graph device (the dict device skips the graph itself)
            window.scratchRun.graph = buildGraphFrames(window.scratchRun, structure, res, usesPasted && structure === pasted && lastShown && lastShown.type === 'graph' ? (lastShown.reprs || lastShown.nodes.map(nodeRepr)) : []);
            window.scratchRun.events = buildEvents(window.scratchRun);
          } else if (structure) {
            window.scratchRun.list = buildListFrames(window.scratchRun, structure);
            // S13: with no paste, code that never builds a list keeps the stage as it is. With a paste, the device
            // stays on and says the name isn't a list at that step — a run never shows the stale paste.
            if (!window.scratchRun.list.frames.some((f) => f.values || f.rows) && !pasted) window.scratchRun.list = null;
            const first = window.scratchRun.list && window.scratchRun.list.frames.find((f) => f.values || f.rows);
            if (auto && first && first.kind === 'str') window.scratchRun.shownAs = 'string';
            window.scratchRun.pointers = buildPointers(window.scratchRun, structure, res.index_users || []);   // S10
            window.scratchRun.cursor = buildCursor(window.scratchRun, structure);   // anim-ic
          }
          showDetected(window.scratchRun, structure, res.usage || {}, usesPasted && structure === pasted);
          if (res.stopped === 'step_limit') status(window.scratchRun.capCalls
            ? `Stopped at the ${cap.toLocaleString()}-step limit with ${window.scratchRun.capCalls.toLocaleString()} calls stacked up. Frozen there; scrub back to watch the calls pile up.`
            : `Stopped at the ${cap.toLocaleString()}-step limit — this could be a loop that never ends, or just a long run. Frozen there; scrub back to watch it.`);
          else if (res.stopped === 'time_limit') status(`Stopped after ${timeLimitS(window.scratchRun)} seconds at step ${n} — scrub back to watch.`);
          else if (res.timeout) { status('Stopped after 2 seconds: Python was still busy on one line.'); $('scratch-stackwrap').replaceChildren(stallCard()); }
          else if (window.scratchRun.recursion) status(`Python stopped the run: ${(window.scratchRun.recursion.depth - 1).toLocaleString()} calls deep, past its recursion limit. Showing the deepest step.`);
          else if (err) status(`${err.type} on line ${err.line ?? '?'}: ${err.message} — ${n} step${n === 1 ? '' : 's'} ran.`);
          else status(`Ran ${n} step${n === 1 ? '' : 's'}.` + skippedNote(res));
          markStale();   // edited while it ran: stale from the start
          if (n) { $('scratch-scrub').max = String(n - 1); $('scratch-scrubber').hidden = false; }
          stepBy = 'events';   // a traversal with events starts stepping by events
          // S13: a RecursionError freezes at max depth; S14: a step-cap run freezes on its cap step (the structure stuck mid-loop)
          landOn(window.scratchRun.recursion ? window.scratchRun.recursion.step : res.stopped ? n - 1 : 0);
          revealStage();
        } finally { if (token === runToken) $('ctl-run').disabled = false; }
      }
      // Stop: always live. Ends playback, puts the stage back to the pasted structure and clears the variables. Only
      // when a run is actually on the worker is the worker killed (a fresh one boots via the shim); an idle Stop
      // leaves Python running, so the next Run is instant. The editor code is kept.
      async function stop() {
        runToken += 1; clearRunView(); $('ctl-run').disabled = false;
        if (inFlight > 0 && window.goatShimInfo && typeof window.goatShimInfo.restart === 'function') window.goatShimInfo.restart();
        if (lastShown) render(lastShown);
        status('Stopped. Your code is still in the editor — press Run to run it again.');
      }
      $('ctl-run').addEventListener('click', () => run());
      $('ctl-play').addEventListener('click', () => (playing() ? pause() : play()));
      $('ctl-back').addEventListener('click', () => { pause(); if (window.scratchRun) goPos(curPos(window.scratchRun) - 1); });
      $('ctl-fwd').addEventListener('click', () => { pause(); if (window.scratchRun) goPos(curPos(window.scratchRun) + 1); });
      $('scratch-scrub').addEventListener('input', (e) => { pause(); if (window.scratchRun) goPos(Number(e.target.value)); });
      $('ctl-stop').addEventListener('click', stop);
      // Keyboard: ← → step, Space play/pause, Home/End first/last step — not while typing (the code box, the input,
      // the speed select, the scrubber) and not with a modifier. Space plays only when focus is on the page or a
      // non-interactive element: on a focused button, link or radio it keeps its native meaning (presses that control).
      document.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
        const t = e.target instanceof Element ? e.target : null;
        if (t && (t.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(t.tagName))) return;
        const r = window.scratchRun; if (!r || !r.steps.length) return;
        const go = { ArrowLeft: () => curPos(r) - 1, ArrowRight: () => curPos(r) + 1, Home: () => 0, End: () => lastPos(r) }[e.key];
        if (go) { e.preventDefault(); pause(); goPos(go()); return; }
        if (e.key !== ' ' || e.shiftKey) return;
        if (t && t.closest('button, a[href], summary, [role=button], [role=radio], [role=checkbox], [role=tab], [role=link]')) return;
        e.preventDefault(); if (!e.repeat) (playing() ? pause() : play());
      });
      // Boot Python ahead of the first Run once the page has been idle a moment after load. The worker boots off the
      // main thread, so the page itself paints as before.
      const preboot = () => { shim().catch(() => {}); };
      window.addEventListener('load', () => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(preboot, { timeout: 2000 }) : preboot()), 1000));
    })();
