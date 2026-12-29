// Vesper wiring workbench: canvas, panels, saving. Rules and geometry are in model.js, parts in parts.js.
(function () {
  const M = window.VModel, V = window.VParts, KEY = 'vesper-wiring-scene';
  const $ = (id) => document.getElementById(id), svg = $('svg'), stage = $('stage');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const f1 = (n) => (Math.round(n * 10) / 10).toString(), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const LAYERS = { labels: 'Labels', dims: 'Dimensions on every part', warnings: 'Warning badges', colors: 'Wire colours (off: by status)', detail: 'Board detail and silkscreen', xray: 'See-through HAT (shows the Pi)', dock: 'Dock area', wires: 'Wires', snap: 'Snap parts to 1 mm grid' };
  const LAYERS_ON = { labels: true, dims: false, warnings: true, colors: true, detail: true, xray: false, dock: true, wires: true, snap: true };
  const PROV = { manufacturer: 'manufacturer', datasheet: 'datasheet', measured: 'measured by you', photo_estimated: 'estimated from drawing or photo', unknown: 'not measured' };
  const PALETTE = [['#d62a22', 'red'], ['#222222', 'black'], ['#e8b800', 'yellow'], ['#f07a13', 'orange'], ['#7a4a22', 'brown'], ['#1f8a45', 'green'], ['#1f63c9', 'blue'], ['#7d3fb0', 'purple'], ['#8b9298', 'grey'], ['#f2f2ee', 'white']];
  const EXT = { tt_motor_left: [-28.5, -21.5, 0, 0], tt_motor_right: [0, -21.5, 28.5, 0], c920: [0, -11, 0, 0], servo: [0, -10, 0, 0], hw201: [-8, 0, 0, 0], ir_receiver: [0, 0, 0, 5], hx53: [0, 0, 0, 5] };

  let scene, layers = { ...LAYERS_ON }, view = null, issues = [], sel = null, pinSel = null, tool = 'select', tab = 'check', filter = 'all';
  let v3 = null, on3d = false, cam3 = null;   // the 3D view, once loaded
  let undoStack = [], redoStack = [], measure = [], pending = null, popup = null, drag = null, dirtyAt = 0;
  const comp = (id) => scene.components.find((c) => c.id === id), wire = (id) => scene.wires.find((w) => w.id === id);
  const shown = (c) => layers.dock || c.group !== 'dock';
  const wireShown = (w) => { const a = comp(w.fromComponentId), b = comp(w.toComponentId); return layers.wires && a && b && shown(a) && shown(b); };

  // ================================================================ saving
  let saveTimer, cloud = null, meta = { rev: null, dirty: false };
  const contents = () => JSON.stringify({ components: scene.components, wires: scene.wires });
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.setItem(KEY, JSON.stringify({ ...scene, layers, view, view3d: { on: on3d, cam: v3 ? v3.camera() : cam3 }, cloudRev: meta.rev, cloudDirty: meta.dirty })); $('saved').textContent = cloud ? $('saved').textContent : 'Saved on this device'; } catch (e) { $('saved').textContent = 'Not saved: browser storage is full or blocked'; }
  }
  function save(edit) {
    if (edit) { scene.savedAt = Date.now(); meta.dirty = true; dirtyAt = scene.savedAt; if (cloud) cloud.push(); }
    clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 120);
  }
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* storage blocked: start from the default */ }
    if (raw) try {
      const s = M.parseScene(raw), o = JSON.parse(raw);
      scene = s; layers = { ...LAYERS_ON, ...(o.layers || {}) };
      if (o.view && [o.view.x, o.view.y, o.view.k].every(Number.isFinite) && o.view.k > 0) view = o.view;
      if (o.view3d) { on3d = o.view3d.on === true; if (Array.isArray(o.view3d.cam) && o.view3d.cam.length === 6 && o.view3d.cam.every(Number.isFinite)) cam3 = o.view3d.cam; }
      meta = { rev: o.cloudRev || null, dirty: !!o.cloudDirty };
      return;
    } catch (e) { setTimeout(() => say('Your saved scene could not be read, so the default is showing. ' + e.message), 50); }
    scene = V.defaultScene(window.VESPER_DOCK_IP);
  }

  // On claude.ai the page also keeps one shared copy, so the laptop and the phone at the bench match.
  async function connectCloud() {
    if (!window.claude || !window.claude.use) return;
    const db = await window.claude.use('db').catch(() => null);
    if (!db) return;
    const doc = db.doc('scenes/vesper'); let busy = false, again = false, ready = false, timer, asking = false;
    const adopt = (d) => { const s = M.parseScene(d.json); scene = s; meta = { rev: d.rev, dirty: false }; undoStack = []; redoStack = []; sel = null; closePop(); refresh(); saveNow(); $('saved').textContent = 'Saved, matches your other devices'; };
    async function write() {
      if (busy) { again = true; return; } busy = true; $('saved').textContent = 'Saving…';
      const rev = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), stamp = dirtyAt;
      try { await doc.set({ json: JSON.stringify({ app: scene.app, schema: scene.schema, units: 'mm', components: scene.components, wires: scene.wires, savedAt: scene.savedAt }), rev }); meta.rev = rev; if (dirtyAt === stamp) meta.dirty = false; saveNow(); $('saved').textContent = 'Saved to your account'; } catch (e) { $('saved').textContent = 'Saved on this device only'; }
      busy = false; if (again) { again = false; write(); }
    }
    cloud = { push() { if (!ready || asking) return; clearTimeout(timer); timer = setTimeout(write, 900); } };
    const seen = async (snap) => {
      if (snap.metadata && snap.metadata.fromCache) return;
      const d = snap.exists ? snap.data() : null, first = !ready; ready = true;
      if (!d) { if (first && meta.dirty) write(); return; }
      if (d.rev === meta.rev || busy) { if (first && meta.dirty) write(); return; }
      if (!meta.dirty) { if (!drag) try { adopt(d); } catch (e) { say('The copy from your other device could not be read.'); } return; }
      if (asking) return; asking = true;
      const pick = await ask('This device and another one both changed the wiring', 'Only one version can be kept. Export this one first from the File menu if you are not sure.', [['mine', 'Keep this device\'s'], ['theirs', 'Use the other version']]);
      asking = false; if (pick === 'theirs') adopt(d); else if (pick === 'mine') { meta.rev = d.rev; write(); }
    };
    doc.onSnapshot(seen, () => { $('saved').textContent = 'Saved on this device only'; });
  }

  // ================================================================ edits, undo
  const snapshot = () => contents();
  function restore(json) { const s = JSON.parse(json); scene.components = s.components; scene.wires = s.wires; if (sel && !(sel.kind === 'wire' ? wire(sel.id) : comp(sel.id))) sel = null; }
  const issueKeys = () => new Set(issues.map((i) => i.key));
  function commit(fn, o = {}) {
    const before = o.before || snapshot(), old = o.known || issueKeys();
    if (fn) fn();
    if (snapshot() === before) { refresh(o); return; }
    undoStack.push(before); if (undoStack.length > 80) undoStack.shift(); redoStack = [];
    if (!o.keepPop) closePop();
    refresh(o); save(true);
    const fresh = issues.find((i) => !i.quiet && i.severity !== 'info' && !i.override && !old.has(i.key));
    if (fresh) openPop(fresh, true);
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); closePop(); refresh(); save(true); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); closePop(); refresh(); save(true); }

  // ================================================================ drawing
  const S = () => view.k;
  function bounds(list = scene.components.filter(shown), pad = 12) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of list) {
      const e = EXT[c.type] || [0, 0, 0, 0], W = c.widthMm, H = c.heightMm;
      for (const [x, y] of [[e[0], e[1]], [W + e[2], e[1]], [W + e[2], H + e[3]], [e[0], H + e[3]]]) { const p = M.toWorld(c, x, y); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    }
    return x0 === Infinity ? { x: 0, y: 0, w: 100, h: 100 } : { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
  }
  const zoneOf = (c) => c.group === 'dock' ? 'dock' : 'robot';
  // The pane drawn behind an area: its parts plus a margin, with a strip on top for the title.
  function pane(z, list) { const b = bounds(list, z === 'dock' ? 24 : 14); return { x: b.x, y: b.y - 10, w: b.w, h: b.h + 10, top: b.y }; }
  const others = (c) => { const g = stackOf(c); return scene.components.filter((o) => zoneOf(o) === zoneOf(c) && !g.includes(o)); };
  // The pane grows and shrinks with its parts, so centre on the pane the other parts make: that is where its middle ends up.
  function centre(c, axis) {
    const rest = others(c); if (!rest.length) return;
    const g = stackOf(c), p = pane(zoneOf(c), rest), b = g.map(boxOf), x = axis === 'x';
    const mid = (Math.min(...b.map((q) => x ? q.x0 : q.y0)) + Math.max(...b.map((q) => x ? q.x1 : q.y1))) / 2, d = (x ? p.x + p.w / 2 : p.y + p.h / 2) - mid;
    g.forEach((o) => { const k = x ? 'xMm' : 'yMm'; o[k] = Math.round((o[k] + d) * 1e6) / 1e6; });
  }
  function drawZones() {
    return ['robot', 'dock'].map((z) => {
      const list = scene.components.filter((c) => zoneOf(c) === z); if (!list.length || (z === 'dock' && !layers.dock)) return '';
      const b = pane(z, list);
      return `<g><rect data-pane="${z}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="5" fill="${z === 'dock' ? '#dfeaf2' : '#ffffff'}" fill-opacity=".62" stroke="${z === 'dock' ? '#4c7a9b' : '#8f958f'}" stroke-width=".5"/>`
        + `<text x="${b.x + 5}" y="${b.top}" font-size="7.5" font-weight="700" fill="${z === 'dock' ? '#28516e' : '#3c423e'}">${z === 'dock' ? 'Dock' : 'Robot'}</text>`
        + (z === 'robot' ? `<text x="${b.x + b.w - 5}" y="${b.top - 0.5}" font-size="5.5" text-anchor="end" fill="#3c423e">front of robot ▲</text>` : '') + '</g>';
    }).join('');
  }
  const PINFILL = { sig: '#f5cf00', vcc: '#e02b20', gnd: '#26282a', a: '#d9dcde', b: '#d9dcde', mid: '#9aa1a6', usb: '#8fc3ff' };
  function covered(c, p) {   // a pin under the board stacked on top cannot be reached
    if (p.edge) return false;
    const top = scene.components.find((h) => h.stackedOn === c.id); if (!top) return false;
    const q = M.pinWorld(c, p), l = M.toLocal(top, q.x, q.y);
    return l.x > 0 && l.y > 0 && l.x < top.widthMm && l.y < top.heightMm;
  }
  function drawPart(c) {
    const t = V.PARTS[c.type] || V.PARTS.generic, W = c.widthMm, H = c.heightMm, on = sel && sel.kind === 'part' && sel.id === c.id;
    const px = (p) => c.flipped ? W - p.xMm : p.xMm;
    let art;
    if (c.flipped) art = `<rect width="${W}" height="${H}" rx="1.5" fill="#3e6652" stroke="#1c3529" stroke-width=".3"/><text x="${W / 2}" y="${H / 2}" font-size="${clamp(W / 9, 1.8, 5)}" fill="#fff" text-anchor="middle">back view (mirrored)</text>`;
    else if (!layers.detail || !t.draw) art = V.drawBox({ w: W, h: H });
    else art = `<g transform="scale(${W / t.w} ${H / t.h})">${t.draw()}</g>`;
    const pins = c.pins.map((p) => {
      const x = px(p), hide = covered(c, p) && !layers.xray, big = /usb|other/.test(p.kind) || p.portClass === 'i2c' && /port/.test(p.portId);
      if (hide) return '';
      const small = p.portId === 'header' && c.type === 'pi3b';
      return `<g data-pin="${esc(p.id)}">${big ? `<circle cx="${x}" cy="${p.yMm}" r="1.25" fill="${PINFILL.usb}" stroke="#123" stroke-width=".3"/>` : `<rect x="${x - 1.12}" y="${p.yMm - 1.12}" width="2.24" height="2.24" rx=".35" fill="${PINFILL[p.role] || '#ddd'}" stroke="#0007" stroke-width=".12"/><circle cx="${x}" cy="${p.yMm}" r="${small ? 0.4 : 0.48}" fill="${p.role === 'gnd' ? '#e8d27a' : '#4a4320'}"/>`}</g>`;
    }).join('');
    const back = c.flipped ? c.pins.filter((p) => c.pins.length < 60).map((p) => `<text x="${px(p)}" y="${p.yMm + 3}" font-size="1.3" fill="#fff" text-anchor="middle">${esc(p.label.split(' ')[0])}</text>`).join('') : '';
    const front = c.type === 'pi3b' && { top: [W / 2, -2, 0], bottom: [W / 2, H + 2, 180], left: [-2, H / 2, -90], right: [W + 2, H / 2, 90] }[c.frontEdge];
    return `<g data-part="${esc(c.id)}" transform="translate(${c.xMm} ${c.yMm}) rotate(${c.rotationDeg} ${W / 2} ${H / 2})" ${c.type === 'fusion_hat' && layers.xray ? 'opacity=".38"' : ''}>${art}${pins}${back}`
      + (front ? `<path transform="translate(${front[0]} ${front[1]}) rotate(${front[2]})" d="M-4 0H4L0-5Z" fill="#0a5fe0"/>` : '')
      + (on ? `<rect x="-1.2" y="-1.2" width="${W + 2.4}" height="${H + 2.4}" rx="2" fill="none" stroke="#0a5fe0" stroke-width="${2.2 / S()}"/>` : '') + '</g>';
  }
  const STATUS = { verified: '#1b7a3d', unverified: '#c77700', suspect: '#c81e14', planned: '#1f63c9' };
  function drawWire(w) {
    const r = M.route(scene, w); if (!r || !wireShown(w)) return '';
    const on = sel && sel.kind === 'wire' && sel.id === w.id, col = layers.colors ? w.color : STATUS[w.status], dim = sel && sel.kind === 'wire' && !on;
    return `<g data-wire="${esc(w.id)}" fill="none" stroke-linecap="round" ${dim ? 'opacity=".28"' : ''}>`
      + `<path d="${r.d}" stroke="#000" stroke-opacity="0" stroke-width="${Math.max(3, 14 / S())}" pointer-events="stroke"/>`
      + (on ? `<path d="${r.d}" stroke="#0a5fe0" stroke-opacity=".45" stroke-width="4"/>` : '')
      + `<path d="${r.d}" stroke="${/^#(f|e)/i.test(col) ? '#3a3a30' : '#fff'}" stroke-width="1.6"/><path d="${r.d}" stroke="${col}" stroke-width="1.1"/>`
      + (w.status !== 'verified' ? `<path d="${r.d}" stroke="${/^#(f|e)/i.test(col) ? '#000' : '#fff'}" stroke-opacity=".6" stroke-width=".45" stroke-dasharray="1.6 2.6"/>` : '') + '</g>';
  }
  // Plug ends sit above every wire, so a row of three stays readable where the leads run over each other.
  const drawPlugs = () => scene.wires.filter(wireShown).map((w) => { const r = M.route(scene, w), col = layers.colors ? w.color : STATUS[w.status]; return r ? [r.a, r.b].map((p) => `<rect x="${p.x - 0.95}" y="${p.y - 0.95}" width="1.9" height="1.9" rx=".4" fill="${col}" stroke="${/^#(f|e)/i.test(col) ? '#3a3a30' : '#fff'}" stroke-width=".28" pointer-events="none"/>`).join('') : ''; }).join('');
  const pill = (x, y, s, size, o = {}) => {
    const w = s.length * size * (o.bold ? 0.585 : 0.56) + size * 0.9 + (o.dot ? size * 0.9 : 0), h = size * 1.45, left = o.anchor === 'start' ? x : o.anchor === 'end' ? x - w : x - w / 2;
    return `<g pointer-events="none"><rect x="${left}" y="${y - h / 2}" width="${w}" height="${h}" rx="${size * 0.3}" fill="${o.fill || '#fff'}" fill-opacity="${o.fill ? 1 : 0.92}" stroke="${o.stroke || '#0004'}" stroke-width="${size * 0.07}"/>`
      + (o.dot ? `<circle cx="${left + size * 0.8}" cy="${y}" r="${size * 0.3}" fill="${o.hollow ? '#fff' : o.dot}" stroke="${o.dot}" stroke-width="${size * 0.14}"/>` : '')
      + `<text x="${left + w / 2 + (o.dot ? size * 0.45 : 0)}" y="${y + size * 0.35}" font-size="${size}" text-anchor="middle" fill="${o.ink || '#17191b'}" ${o.bold ? 'font-weight="650"' : ''}>${esc(s)}</text></g>`;
  };
  // Port callouts round the HAT, in HAT coordinates: [port, anchor x, y, label x, y]
  const CALL = [['M0', 69.8, 0, 62, -8], ['M1', 83.3, 0, 90, -8], ['BAT', 1, 34.2, -9, 45], ['USB-C charge', 11.3, 57, 2, 73], ['GPIO22', 33.4, 56, 18, 64], ['GPIO27', 35.95, 56, 28, 73], ['GPIO4', 38.5, 56, 41, 64], ['GPIO17', 41.1, 56, 50, 73], ['M3', 69.8, 56, 70, 64], ['M2', 83.3, 56, 84, 64], ['P3', 64.5, 36.9, 96, 32], ['P2', 64.5, 39.5, 96, 39.5], ['P1', 64.5, 42, 96, 47], ['P0', 64.5, 44.6, 96, 54.5]];
  function boxOf(c) { const q = M.corners(c), xs = q.map((p) => p.x), ys = q.map((p) => p.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; }
  const sizeText = (c) => c.dimensionProvenance === 'unknown' ? `not measured (drawn ${f1(c.widthMm)} × ${f1(c.heightMm)})` : `${f1(c.widthMm)} × ${f1(c.heightMm)} mm${c.dimensionProvenance === 'photo_estimated' ? ' est.' : ''}`;
  function drawLabels(k = S()) {
    let s = ''; const sz = Math.min(12.5 / k, 6);
    if (layers.labels) for (const c of scene.components.filter(shown)) {
      if (c.type === 'fusion_hat') { const fs = Math.min(12 / k, 4.6); for (const [p, ax, ay, lx, ly] of CALL) { const a = M.toWorld(c, ax, ay), l = M.toWorld(c, lx, ly); s += `<path d="M${a.x} ${a.y}L${l.x} ${l.y}" stroke="#17191b" stroke-width="${0.9 / k}" stroke-opacity=".6" pointer-events="none"/>` + pill(l.x, l.y, p, fs, { fill: /^P/.test(p) ? '#e6dcff' : /^GPIO/.test(p) ? '#fff3b0' : '#fff' }); } }
      const under = scene.components.find((h) => h.stackedOn === c.id); if (under) continue;
      const b = boxOf(c), e = EXT[c.type] || [0, 0, 0, 0], below = /^(ir_receiver|hx53|battery|usb_charger|tt_)/.test(c.type) && !c.rotationDeg;
      const base = c.stackedOn && comp(c.stackedOn);
      s += pill(c.type === 'fusion_hat' ? b.x0 + 45 : (b.x0 + b.x1) / 2, below ? b.y1 + e[3] + sz * 1.1 : b.y0 + (c.rotationDeg ? 0 : e[1]) - sz * 1.1, base ? 'Pi 3B under Fusion HAT+' : c.name, sz, { dot: STATUS[c.status], hollow: c.status !== 'verified', bold: true, anchor: c.type === 'fusion_hat' ? 'end' : 'middle' });
    }
    for (const c of scene.components.filter(shown)) if (layers.dims || (sel && sel.kind === 'part' && sel.id === c.id)) {
      const off = 5 / k + 3, a = M.toWorld(c, 0, c.heightMm + off), b = M.toWorld(c, c.widthMm, c.heightMm + off), d = M.toWorld(c, c.widthMm + off, 0), e = M.toWorld(c, c.widthMm + off, c.heightMm), un = c.dimensionProvenance === 'unknown';
      const line = (p, q) => `<path d="M${p.x} ${p.y}L${q.x} ${q.y}" stroke="${un ? '#c77700' : '#0a5fe0'}" stroke-width="${1.6 / k}" ${un ? `stroke-dasharray="${4 / k}"` : ''} pointer-events="none"/><circle cx="${p.x}" cy="${p.y}" r="${2.5 / k}" fill="#0a5fe0"/><circle cx="${q.x}" cy="${q.y}" r="${2.5 / k}" fill="#0a5fe0"/>`;
      const t = (v) => un ? `${f1(v)}? unverified` : `${f1(v)} mm`;
      s += line(a, b) + pill((a.x + b.x) / 2, (a.y + b.y) / 2, t(c.widthMm), sz * 0.95, { ink: un ? '#a85b00' : '#0a4fbd' }) + line(d, e) + pill((d.x + e.x) / 2, (d.y + e.y) / 2, t(c.heightMm), sz * 0.95, { ink: un ? '#a85b00' : '#0a4fbd', anchor: 'start' });
    }
    if (layers.warnings) {
      const seen = new Map();
      for (const i of issues) { if (i.severity === 'info' || i.override) continue; const id = i.wireId || i.compId; if (!seen.has(id)) seen.set(id, i); }
      for (const i of seen.values()) {
        let p; if (i.wireId) { const w = wire(i.wireId), r = wireShown(w) && M.route(scene, w); if (!r) continue; p = r.mid; } else { const c = comp(i.compId); if (!shown(c)) continue; p = M.toWorld(c, -1.5, -1.5); }
        const r = Math.min(9 / k, 5);
        s += `<g data-issue="${esc(i.key)}" style="cursor:pointer"><circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${i.severity === 'error' ? '#c81e14' : '#ffb01f'}" stroke="#fff" stroke-width="${r * 0.18}"/><text x="${p.x}" y="${p.y + r * 0.45}" font-size="${r * 1.35}" font-weight="700" text-anchor="middle" fill="${i.severity === 'error' ? '#fff' : '#17191b'}">!</text></g>`;
      }
    }
    return s;
  }
  function drawOverlay() {
    const k = S(); let s = '';
    const ring = (p, col = '#0a5fe0', r = Math.max(2.1, 8 / k)) => `<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="none" stroke="${col}" stroke-width="${2.5 / k}" pointer-events="none"/>`;
    if (sel && sel.kind === 'wire') {
      const w = wire(sel.id), r = w && M.route(scene, w);
      if (r && wireShown(w)) {
        r.mids.forEach((p, i) => { s += `<g data-h="mid:${i}" style="cursor:grab"><circle cx="${p.x}" cy="${p.y}" r="${11 / k}" fill="transparent"/><circle cx="${p.x}" cy="${p.y}" r="${5 / k}" fill="#fff" fill-opacity=".85" stroke="#0a5fe0" stroke-width="${1.2 / k}"/></g>`; });
        (w.bendPointsMm || []).forEach((p, i) => { s += `<g data-h="bend:${i}" style="cursor:grab"><circle cx="${p.xMm}" cy="${p.yMm}" r="${13 / k}" fill="transparent"/><rect x="${p.xMm - 5.5 / k}" y="${p.yMm - 5.5 / k}" width="${11 / k}" height="${11 / k}" fill="#0a5fe0" stroke="#fff" stroke-width="${1.5 / k}"/></g>`; });
        [['from', r.a], ['to', r.b]].forEach(([e, p]) => { s += ring(p) + `<g data-h="end:${e}" style="cursor:grab"><circle cx="${p.x}" cy="${p.y}" r="${15 / k}" fill="transparent"/><circle cx="${p.x}" cy="${p.y}" r="${6 / k}" fill="#0a5fe0" fill-opacity=".55" stroke="#fff" stroke-width="${2 / k}"/></g>`; });
      }
    }
    if (sel && sel.kind === 'part') {
      const c = comp(sel.id);
      if (c && shown(c) && !c.locked) {
        const top = (EXT[c.type] || [0, 0])[1], a = M.toWorld(c, c.widthMm / 2, top), b = M.toWorld(c, c.widthMm / 2, top - 46 / k);
        s += `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="#0a5fe0" stroke-width="${1.5 / k}" pointer-events="none"/><g data-h="rot" style="cursor:grab"><circle cx="${b.x}" cy="${b.y}" r="${20 / k}" fill="transparent"/><circle cx="${b.x}" cy="${b.y}" r="${9 / k}" fill="#0a5fe0" stroke="#fff" stroke-width="${2 / k}"/><path transform="translate(${b.x} ${b.y}) scale(${1 / k})" d="M3.5 -2.6A4.4 4.4 0 1 0 4.2 1.4M4.6 -5V-1.6H1.2" fill="none" stroke="#fff" stroke-width="1.5"/></g>`;
      }
    }
    if (pinSel) { const c = comp(pinSel.c), p = c && c.pins.find((x) => x.id === pinSel.p); if (p) s += ring(M.pinWorld(c, p)); }
    if (pending) { const p = pending.at; s += ring(p, '#c81e14', Math.max(2.6, 11 / k)); }
    if (drag && drag.ghost) { s += `<path d="M${drag.anchor.x} ${drag.anchor.y}L${drag.pt.x} ${drag.pt.y}" stroke="#0a5fe0" stroke-width="${3 / k}" stroke-dasharray="${7 / k} ${5 / k}" pointer-events="none"/>`; if (drag.target) s += ring(drag.target.at, '#1b7a3d', Math.max(2.4, 12 / k)); }
    if (measure.length) {
      s += measure.map((p) => `<path d="M${p.x - 6 / k} ${p.y}h${12 / k}M${p.x} ${p.y - 6 / k}v${12 / k}" stroke="#b0007a" stroke-width="${2 / k}"/>`).join('');
      if (measure[1]) { const [a, b] = measure; s += `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="#b0007a" stroke-width="${2 / k}"/>` + pill((a.x + b.x) / 2, (a.y + b.y) / 2, f1(M.dist(a, b)) + ' mm', 14 / k, { fill: '#b0007a', ink: '#fff', bold: true }); }
    }
    return s;
  }
  const defs = '<defs><pattern id="mm1" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#9aa59a" stroke-width=".05"/></pattern><pattern id="mm10" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#8b978d" stroke-width=".22"/></pattern></defs>';
  svg.innerHTML = defs + '<g id="world"><g id="gGrid"></g><g id="gZones"></g><g id="gParts"></g><g id="gWires"></g><g id="gLabels"></g><g id="gOver"></g></g>';
  const paint = {
    view() {
      $('world').setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
      const b = stage.getBoundingClientRect(), x = -view.x / view.k, y = -view.y / view.k, w = b.width / view.k, h = b.height / view.k, X = Math.floor(x / 10) * 10, Y = Math.floor(y / 10) * 10;
      const g = (id, o) => `<rect x="${X}" y="${Y}" width="${w + 20}" height="${h + 20}" fill="url(#${id})" opacity="${o}"/>`;
      $('gGrid').innerHTML = (view.k > 4 ? g('mm1', clamp((view.k - 4) / 3, 0.3, 1)) : '') + g('mm10', 0.75);
      const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => n * view.k >= 60) || 500;
      $('scale').firstElementChild.style.width = nice * view.k + 'px'; $('scale').lastElementChild.textContent = `${nice} mm`;
      $('scale').dataset.mm = nice;
    },
    parts() { $('gZones').innerHTML = drawZones(); $('gParts').innerHTML = scene.components.filter(shown).map(drawPart).join(''); },
    wires() { $('gWires').innerHTML = scene.wires.map(drawWire).join('') + drawPlugs(); },
    labels() { $('gLabels').innerHTML = drawLabels(); },
    over() { $('gOver').innerHTML = drawOverlay(); },
    solid() { if (on3d && v3) v3.update(); },
    all() { paint.view(); paint.parts(); paint.wires(); paint.labels(); paint.over(); paint.solid(); placePop(); },
  };
  let raf = 0; const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint.all(); }); };
  function refresh(o = {}) { issues = M.validate(scene); paint.all(); chrome(); if (o.panel !== false) panel(); else derived(); }
  function chrome() {
    document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === tool));
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
    svg.setAttribute('class', tool === 'select' ? '' : 't-' + tool);
    document.querySelectorAll('[data-dim]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.dim === '3') === on3d));
    document.querySelectorAll('[data-tool]').forEach((b) => { b.disabled = on3d; });
    $('view3d').hidden = $('angles').hidden = !on3d; svg.style.display = on3d ? 'none' : ''; $('scale').hidden = on3d;
    $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length;
    $('nwarn').textContent = issues.filter((i) => i.severity !== 'info' && !i.override).length || '';
  }
  function fit(list) {
    const b = bounds(list, 32), r = stage.getBoundingClientRect(); if (!r.width) return;
    const k = clamp(Math.min(r.width / b.w, r.height / b.h), 0.3, 40);
    view = { k, x: r.width / 2 - (b.x + b.w / 2) * k, y: r.height / 2 - (b.y + b.h / 2) * k }; paint.all(); save();
  }
  function zoomAt(px, py, f) { const k = clamp(view.k * f, 0.3, 60); view.x = px - (px - view.x) * k / view.k; view.y = py - (py - view.y) * k / view.k; view.k = k; soon(); save(); }
  function reveal(kind, id) {
    if (on3d && v3) return v3.reveal(kind, id);   // pan so the item is on screen; zoom only when it would be unreadable
    let pts; if (kind === 'wire') { const r = M.route(scene, wire(id)); if (!r) return; pts = r.pts; } else pts = M.corners(comp(id));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), r = stage.getBoundingClientRect(), w = Math.max(...xs) - Math.min(...xs) + 40, h = Math.max(...ys) - Math.min(...ys) + 40;
    const k = Math.min(Math.max(view.k, 2), r.width / w, r.height / h), cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    view = { k, x: r.width / 2 - cx * k, y: r.height / 2 - cy * k }; paint.all(); save();
  }
  function select(kind, id, o = {}) {
    sel = kind ? { kind, id } : null; pinSel = o.pin || null; if (kind && o.tab !== false) tab = 'inspect';
    paint.parts(); paint.wires(); paint.labels(); paint.over(); paint.solid(); chrome(); panel(); if (o.tab !== false) $('panel').scrollTop = 0;
  }

  // ================================================================ 3D view
  async function set3d(on) {
    if (on && !v3) {
      say('Loading the 3D view…');
      try {
        const lib = await import('./view3d.js');
        on3d = true; chrome();   // the host needs a size before the first frame
        v3 = lib.create($('view3d'), {
          M, V, esc, scene: () => scene, sel: () => sel, layers: () => layers, issues: () => issues, shown, wireShown,
          pane: (z) => { const list = scene.components.filter((c) => zoneOf(c) === z); return list.length && (z !== 'dock' || layers.dock) ? pane(z, list) : null; },
          onPick: (kind, id) => { if (kind) select(kind, id); else { select(null, null, { tab: false }); closePop(); } },
          onIssue: (key) => { const i = issues.find((x) => x.key === key); if (i) { select(i.wireId ? 'wire' : 'part', i.wireId || i.compId); openPop(i, false); } },
          onMove: () => { placePop(); save(); },
        });
        v3.resize(); v3.update(); if (cam3) v3.setCamera(cam3); else v3.look('angle');
      } catch (e) {
        on3d = false; v3 = null; $('view3d').innerHTML = ''; chrome(); paint.all(); save();
        return say(location.protocol === 'file:' ? '3D needs the page opened from a web address, not from a file. Staying in 2D.' : 'This browser could not start 3D graphics. Staying in 2D.');
      }
    }
    on3d = on; if (on) setTool('select'); pending = null; chrome(); if (on) { v3.resize(); v3.update(); say(matchMedia('(pointer: coarse)').matches ? 'One finger turns, two fingers move and zoom.' : 'Drag to turn, right-drag to move. Switch to 2D to edit wires.'); } else { hint(); paint.all(); } save();
  }

  // ================================================================ pointer input
  const pos = (e) => { const r = stage.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; return { px, py, x: (px - view.x) / view.k, y: (py - view.y) / view.k }; };
  function nearPin(p, tolPx, minMm, skip) {
    let best = null, bd = Math.max(minMm, tolPx / view.k);
    for (const c of scene.components) if (shown(c)) for (const q of c.pins) {
      if (covered(c, q) && !layers.xray) continue; if (skip && skip.c === c.id && skip.p === q.id) continue;
      const at = M.pinWorld(c, q), d = M.dist(at, p); if (d < bd) { bd = d; best = { c: c.id, p: q.id, at }; }
    }
    return best;
  }
  const pinText = (t) => { const c = comp(t.c), p = c.pins.find((x) => x.id === t.p); return `${c.name}: ${p.label}`; };
  function tip(text, p) { const t = $('tip'); t.hidden = !text; if (!text) return; t.textContent = text; const r = stage.getBoundingClientRect(); t.style.left = clamp(p.px + 16, 4, r.width - t.offsetWidth - 4) + 'px'; t.style.top = clamp(p.py - 44, 4, r.height - 34) + 'px'; }
  const stackOf = (c) => scene.components.filter((o) => o === c || o.stackedOn === c.id || c.stackedOn === o.id || (c.stackedOn && o.stackedOn === c.stackedOn));
  const pointers = new Map(); let pinch = null;
  const roleColor = (p) => ({ vcc: '#d62a22', gnd: '#222222', sig: '#e8b800', a: '#d62a22', b: '#222222' }[p.role] || '#5b6168');

  function connect(a, b) {
    if (a.c === b.c && a.p === b.p) return;
    const isBoard = (t) => /^(pi3b|fusion_hat|esp32s3)$/.test(comp(t.c).type); if (isBoard(a) && !isBoard(b)) [a, b] = [b, a];
    const pa = comp(a.c).pins.find((p) => p.id === a.p), pb = comp(b.c).pins.find((p) => p.id === b.p), id = V.uid('w');
    sel = { kind: 'wire', id }; tab = 'inspect';
    commit(() => scene.wires.push({ id, fromComponentId: a.c, fromPinId: a.p, toComponentId: b.c, toPinId: b.p, label: `${comp(a.c).name} ${pa.label}`, color: roleColor(pa.role === 'usb' ? pb : pa), status: 'planned', notes: '', cableType: 'Dupont jumper', bendPointsMm: [], checked: false, overrides: [] }));
  }
  function reland(id, e, t) { const w = wire(id); if (w[e + 'ComponentId'] === t.c && w[e + 'PinId'] === t.p) return; commit(() => { w[e + 'ComponentId'] = t.c; w[e + 'PinId'] = t.p; delete w[e + 'Connector']; w.checked = false; if (w.status === 'verified') w.status = 'unverified'; }); }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button > 1) return;
    e.preventDefault(); closeMenu(); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    svg.setPointerCapture(e.pointerId); const p = pos(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; if (drag && drag.before) { restore(drag.before); refresh(); } drag = null; tip(); pinch = { d: Math.hypot(a.px - b.px, a.py - b.py), cx: (a.px + b.px) / 2, cy: (a.py + b.py) / 2 }; return; }
    if (pointers.size > 2) return;
    const touch = e.pointerType !== 'mouse', h = e.target.closest('[data-h]'), is = e.target.closest('[data-issue]'), pt = e.target.closest('[data-part]'), wr = e.target.closest('[data-wire]');
    const near = nearPin(p, touch ? 15 : 7, 1.27), base = { start: p, pt: p, touch, moved: false };
    if (e.button === 1) drag = { ...base, kind: 'pan', v: { ...view } };
    else if (tool === 'measure') drag = { ...base, kind: 'measure', v: { ...view }, near: nearPin(p, touch ? 14 : 8, 0.8) };
    else if (pending) drag = { ...base, kind: 'place', v: { ...view }, near: nearPin(p, touch ? 24 : 14, 1.6) };
    else if (is) drag = { ...base, kind: 'issue', key: is.dataset.issue, v: { ...view } };
    else if (h) {
      const [k, i] = h.dataset.h.split(':'), w = wire(sel.id);
      if (k === 'rot') { const c = comp(sel.id), q = M.toWorld(c, c.widthMm / 2, c.heightMm / 2); drag = { ...base, kind: 'rot', id: c.id, before: snapshot(), centre: q, a0: Math.atan2(p.y - q.y, p.x - q.x), deg0: c.rotationDeg, group: stackOf(c).map((o) => ({ o, x: o.xMm, y: o.yMm, r: o.rotationDeg })) }; }
      else if (k === 'end') { const r = M.route(scene, w); drag = { ...base, kind: 'end', end: i, wire: w.id, anchor: i === 'from' ? r.b : r.a, own: i === 'from' ? r.a : r.b, ghost: false }; }
      else drag = { ...base, kind: k, i: +i, wire: w.id, before: snapshot() };
    }
    else if (near) drag = { ...base, kind: 'new', from: near, anchor: near.at, ghost: false };
    else if (wr) drag = { ...base, kind: 'wire', id: wr.dataset.wire, v: { ...view } };
    else if (pt) { const c = comp(pt.dataset.part); drag = { ...base, kind: tool === 'wire' ? 'pan' : 'part', id: c.id, before: snapshot(), v: { ...view }, group: stackOf(c).map((o) => ({ o, x: o.xMm, y: o.yMm })), locked: c.locked }; }
    else drag = { ...base, kind: 'pan', v: { ...view }, empty: true };
  });
  svg.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (!pointers.has(e.pointerId)) { if (e.pointerType === 'mouse' && !drag) { const n = nearPin(p, 7, 1.27); tip(n ? pinText(n) : '', p); } return; }
    pointers.set(e.pointerId, p);
    if (pinch && pointers.size >= 2) { const [a, b] = [...pointers.values()], d = Math.hypot(a.px - b.px, a.py - b.py), cx = (a.px + b.px) / 2, cy = (a.py + b.py) / 2; view.x += cx - pinch.cx; view.y += cy - pinch.cy; zoomAt(cx, cy, d / (pinch.d || 1)); pinch = { d, cx, cy }; return; }
    if (!drag) return;
    if (!drag.moved && Math.hypot(p.px - drag.start.px, p.py - drag.start.py) < (drag.touch ? 8 : 4)) return;
    if (!drag.moved) { drag.moved = true; svg.classList.add('dragging'); if (drag.kind === 'part' && drag.locked) { drag.kind = 'pan'; say('This is locked in place. Untick "Locked in place" in its details to move it.'); } }
    drag.pt = p; const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (['pan', 'measure', 'place', 'issue', 'wire'].includes(drag.kind)) { view.x = drag.v.x + p.px - drag.start.px; view.y = drag.v.y + p.py - drag.start.py; }
    else if (drag.kind === 'part') { const sn = (v) => layers.snap ? Math.round(v) : Math.round(v * 100) / 100, a = drag.group[0], mx = sn(a.x + dx) - a.x, my = sn(a.y + dy) - a.y; drag.group.forEach((g) => { g.o.xMm = Math.round((g.x + mx) * 100) / 100; g.o.yMm = Math.round((g.y + my) * 100) / 100; }); }
    else if (drag.kind === 'rot') {   // always worked out from the start of the drag, so nothing accumulates
      const deg = (Math.atan2(p.y - drag.centre.y, p.x - drag.centre.x) - drag.a0) * 180 / Math.PI;
      drag.group.forEach((g) => { g.o.xMm = g.x; g.o.yMm = g.y; g.o.rotationDeg = g.r; });
      turn(comp(drag.id), Math.round((drag.deg0 + deg) / STEP) * STEP - drag.deg0); tip(comp(drag.id).rotationDeg + '°', p);
    }
    else if (drag.kind === 'new' || drag.kind === 'end') { drag.ghost = true; drag.target = nearPin(p, drag.touch ? 26 : 14, 1.8, drag.kind === 'new' ? drag.from : null); tip(drag.target ? '→ ' + pinText(drag.target) : 'Drop on a pin', p); }
    else { const w = wire(drag.wire); if (drag.kind === 'mid') { w.bendPointsMm = w.bendPointsMm || []; w.bendPointsMm.splice(drag.i, 0, { xMm: p.x, yMm: p.y }); drag.kind = 'bend'; } w.bendPointsMm[drag.i] = { xMm: Math.round(p.x * 10) / 10, yMm: Math.round(p.y * 10) / 10 }; }
    soon();
  });
  function up(e) {
    pointers.delete(e.pointerId); if (pinch) { if (pointers.size < 2) pinch = null; if (!pointers.size) drag = null; return; }
    const d = drag; drag = null; svg.classList.remove('dragging'); tip(); if (!d) return;
    if (e.type === 'pointercancel') { if (d.before) restore(d.before); refresh(); return; }
    if (d.moved) {
      if (d.before && d.kind !== 'pan') commit(null, { before: d.before });
      else if (d.kind === 'new') { if (d.target) connect(d.from, d.target); else paint.over(); }
      else if (d.kind === 'end') { if (d.target) reland(d.wire, d.end, d.target); else { paint.over(); say('Not dropped on a pin, so the wire stayed where it was.'); } }
      else { save(); soon(); }
      return;
    }
    if (d.kind === 'measure') { const q = d.near ? d.near.at : { x: d.start.x, y: d.start.y }; measure = measure.length === 1 ? [measure[0], q] : [q]; hint(); paint.over(); }
    else if (d.kind === 'place') { const t = d.near, was = pending; if (!t) { pending = null; hint(); paint.over(); return; } pending = null; hint(); if (was.wire) reland(was.wire, was.end, t); else connect(was.from, t); }
    else if (d.kind === 'end') { pending = { wire: d.wire, end: d.end, at: d.own }; hint(); paint.over(); }
    else if (d.kind === 'new') { if (tool === 'wire') { pending = { from: d.from, at: d.from.at }; hint(); paint.over(); } else { select('part', d.from.c, { pin: d.from }); } }
    else if (d.kind === 'issue') { const i = issues.find((x) => x.key === d.key); if (i) { select(i.wireId ? 'wire' : 'part', i.wireId || i.compId); openPop(i, false); } }
    else if (d.kind === 'wire') select('wire', d.id);
    else if (d.id) select('part', d.id);
    else if (d.empty) { select(null, null, { tab: false }); closePop(); }
  }
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('pointerleave', () => { if (!drag) tip(); });
  svg.addEventListener('dblclick', (e) => { const h = e.target.closest('[data-h^="bend"]'); if (h && sel) { const i = +h.dataset.h.split(':')[1]; commit(() => wire(sel.id).bendPointsMm.splice(i, 1)); } });
  svg.addEventListener('wheel', (e) => { e.preventDefault(); const p = pos(e); if (e.shiftKey) { view.x -= e.deltaX || e.deltaY; soon(); save(); } else zoomAt(p.px, p.py, Math.exp(-clamp(e.deltaY, -120, 120) * (e.ctrlKey ? 0.01 : 0.0022))); }, { passive: false });

  let sayTimer; const say = (t) => { $('hint').textContent = t; clearTimeout(sayTimer); sayTimer = setTimeout(hint, 4200); };
  function hint() { clearTimeout(sayTimer); $('hint').textContent = pending ? (pending.wire ? 'Tap the pin this end should go to. Tap empty space to cancel.' : 'Tap the second pin. Tap empty space to cancel.') : tool === 'wire' ? 'Tap a pin to start a wire, or drag from pin to pin.' : tool === 'measure' ? (measure.length === 2 ? `${f1(M.dist(...measure))} mm. Tap again to start over.` : measure.length ? 'Tap the second point.' : 'Tap two points. Pins snap.') : ''; }
  function setTool(t) { tool = t; pending = null; if (t !== 'measure') measure = []; hint(); chrome(); paint.over(); }

  // ================================================================ warning popup
  function openPop(i, fresh) { popup = { key: i.key, issue: i, fresh, keep: false }; renderPop(); }
  function closePop() { popup = null; $('pop').hidden = true; }
  function renderPop() {
    const i = popup.issue, p = $('pop'); p.className = i.severity; p.hidden = false;
    p.innerHTML = `<button class="x" data-pop="close" aria-label="Close and leave flagged">✕</button><h2 id="pop-title"><span class="sev ${i.severity}">${i.severity === 'error' ? 'Error' : 'Warning'}:</span> ${esc(i.title)}</h2><p>${esc(i.msg)}</p>${i.suggest ? `<p><b>Should be:</b> ${esc(i.suggest)}</p>` : ''}`
      + (popup.keep ? `<label class="f">Why is this right?<textarea id="keep-why" placeholder="For example: rewired on purpose"></textarea></label><div class="row"><button class="main" data-pop="keep-save" disabled>Keep with this reason</button><button data-pop="keep-back">Back</button></div>`
        : `<div class="row">${i.fix ? '<button class="main" data-pop="fix">Fix it</button>' : ''}<button data-pop="keep">Keep anyway</button>${popup.fresh ? `<button data-pop="undo">${i.wireId ? 'Undo wire' : 'Undo change'}</button>` : ''}</div>`);
    placePop(); if (popup.keep) $('keep-why').focus();
  }
  function placePop() {
    if (!popup) return; const i = popup.issue; let q, z;
    if (i.wireId) { const w = wire(i.wireId), e = w && M.end(scene, w, i.atEnd || 'to'); if (!e) return closePop(); q = M.pinWorld(e.comp, e.pin); z = M.pinWorldZ(scene, e.comp, e.pin); } else { const c = comp(i.compId); if (!c) return closePop(); q = M.toWorld(c, c.widthMm, 0); z = M.floorZ(scene, c); }
    const p = $('pop'), r = stage.getBoundingClientRect(), s3 = on3d && v3 ? v3.project(q.x, q.y, z) : null, x = s3 ? s3.x : q.x * view.k + view.x, y = s3 ? s3.y : q.y * view.k + view.y, w = p.offsetWidth, h = p.offsetHeight;
    p.style.left = clamp(x + 22 + w > r.width ? x - w - 22 : x + 22, 8, Math.max(8, r.width - w - 8)) + 'px'; p.style.top = clamp(y - 30, 8, Math.max(8, r.height - h - 8)) + 'px';
  }
  function applyFix(i) { commit(() => { for (const f of i.fix) { const w = wire(f.wireId); w[f.end + 'ComponentId'] = f.compId; w[f.end + 'PinId'] = f.pinId; delete w[f.end + 'Connector']; } }); }
  $('pop').addEventListener('input', () => { const b = $('pop').querySelector('[data-pop=keep-save]'); if (b) b.disabled = !$('keep-why').value.trim(); });
  $('pop').addEventListener('click', (e) => {
    const a = e.target.closest('[data-pop]')?.dataset.pop; if (!a) return; const i = popup.issue;
    if (a === 'close') closePop(); else if (a === 'fix') applyFix(i); else if (a === 'undo') undo();
    else if (a === 'keep' || a === 'keep-back') { popup.keep = a === 'keep'; renderPop(); }
    else if (a === 'keep-save') { const why = $('keep-why').value.trim(); if (!why) return; keep(i, why); }
  });
  function keep(i, reason) { commit(() => { const o = i.wireId ? wire(i.wireId) : comp(i.compId); o.overrides = (o.overrides || []).filter((x) => !(x.ruleId === i.ruleId && x.on === i.on)); o.overrides.push({ ruleId: i.ruleId, on: i.on, reason, at: new Date().toISOString() }); }); }

  // ================================================================ side panel
  const opt = (list, v) => list.map((o) => { const [a, b] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(a)}" ${a === (v ?? '') ? 'selected' : ''}>${esc(b)}</option>`; }).join('');
  const inp = (label, path, v, o = '') => `<label class="f">${label}<input data-f="${path}" value="${esc(v)}" ${o}></label>`;
  const sl = (label, path, list, v) => `<label class="f">${label}<select data-f="${path}">${opt(list, v)}</select></label>`;
  const chk = (label, path, v) => `<label class="c"><input type="checkbox" data-f="${path}" ${v ? 'checked' : ''}>${label}</label>`;
  const issueHtml = (i) => `<div class="issue ${i.severity} ${i.override ? 'over' : ''}"><span class="sev ${i.severity}">${i.override ? 'Kept anyway' : { error: 'Error', warning: 'Warning', info: 'To confirm' }[i.severity]}</span> <b>${esc(i.title)}</b><p>${esc(i.msg)}${i.suggest && !i.override ? ` <b>Should be:</b> ${esc(i.suggest)}.` : ''}</p>${i.override ? `<p><b>Your reason:</b> ${esc(i.override.reason)}</p>` : ''}<div class="row">${i.fix && !i.override ? `<button data-act="fix" data-key="${esc(i.key)}">Fix it</button>` : ''}<button data-act="goto" data-key="${esc(i.key)}">Show</button>${i.override ? `<button data-act="unkeep" data-key="${esc(i.key)}">Remove override</button>` : i.severity !== 'info' ? `<button data-act="keep" data-key="${esc(i.key)}">Keep anyway</button>` : ''}</div></div>`;
  const ends = (w) => { const a = M.end(scene, w, 'from'), b = M.end(scene, w, 'to'); return a && b ? `${M.pinName(a)} → ${M.pinName(b)}` : 'Broken wire'; };

  function panel() { const p = $('panel'), y = p.scrollTop; p.innerHTML = { inspect: inspectHtml, check: checkHtml, warn: warnHtml, parts: partsHtml }[tab](); p.scrollTop = y; derived(); }
  function derived() {   // the bits that change while a field has focus
    const d = $('derived'); if (!d || !sel) { if (tab === 'warn') $('panel').innerHTML = warnHtml(); return; }
    const mine = issues.filter((i) => sel.kind === 'wire' ? i.wireId === sel.id : i.compId === sel.id || (i.wireId && [wire(i.wireId).fromComponentId, wire(i.wireId).toComponentId].includes(sel.id) && comp(sel.id).type !== 'fusion_hat'));
    let h = '';
    if (sel.kind === 'wire') { const w = wire(sel.id), r = M.route(scene, w); h = `<p>Drawn route: <b id="len">${r ? Math.round(r.length) : '?'} mm</b>. Straight line: ${r ? Math.round(r.straight) : '?'} mm.</p>`; const r3 = M.route3d(scene, w); if (r3) h += `<p>With height: <b id="len3">${Math.round(r3.length)} mm</b>${r3.known ? '' : ' <span class="st unverified">from guessed heights</span>'}</p>`; if (!mine.length) h += '<p class="st verified">No problems found with this connection.</p>'; }
    d.innerHTML = h + mine.map(issueHtml).join('');
  }
  function inspectHtml() {
    if (!sel) return `<h2>Nothing selected</h2><p>Click a part or a wire to see its pins, size and notes.</p><p class="muted">Drag from one pin to another to add a wire. Select a wire, then drag its round ends to another pin, or its middle dots to bend it.</p><p class="muted">Select a part and drag its round handle to turn it in 15° steps. Keys: [ and ] turn 15°, R turns 90°.</p><p class="muted">Dashes along a wire mean it is not verified. A dashed outline means the part's size has not been measured.</p>`;
    return sel.kind === 'wire' ? wireHtml(wire(sel.id)) : partHtml(comp(sel.id));
  }
  function wireHtml(w) {
    const a = M.end(scene, w, 'from'), b = M.end(scene, w, 'to'), sibs = scene.wires.filter((x) => plugKey(x) === plugKey(w)), boardPorts = b ? [...new Set(b.comp.pins.filter((p) => p.role !== 'usb').map((p) => p.portId))] : [];
    return `<h2>${esc(w.label)}</h2><p><b>${esc(ends(w))}</b></p><div id="derived"></div>`
      + chk('Checked on the real robot', 'checked', w.checked)
      + inp('Label', 'label', w.label) + `<div class="g2">${sl('Status', 'status', M.STATUSES, w.status)}<label class="f">Colour<input type="color" data-f="color" value="${esc(w.color)}"></label></div><div class="chips">${PALETTE.map(([c, n]) => `<button data-act="color" data-c="${c}" title="${n}" aria-label="${n}" style="background:${c};width:34px;padding:0"></button>`).join('')}</div>`
      + `<label class="f">Notes<textarea data-f="notes">${esc(w.notes)}</textarea></label>`
      + `<div class="g2">${inp('Cable type', 'cableType', w.cableType || '')}${inp('Real cable length (mm)', 'lengthMm', w.lengthMm ?? '', 'type="number" min="1" step="1" placeholder="not measured"')}</div>`
      + `<div class="g2">${inp('Connector, from end', 'fromConnector', w.fromConnector ?? (a ? a.pin.connector || '' : ''))}${inp('Connector, to end', 'toConnector', w.toConnector ?? (b ? b.pin.connector || '' : ''))}</div>`
      + (sibs.length > 1 && boardPorts.length > 1 ? `<label class="f">Move the whole ${sibs.length}-wire plug to<select data-act-change="plug"><option value="">Choose a port…</option>${boardPorts.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>` : '')
      + `<div class="row"><button data-act="straight" ${(w.bendPointsMm || []).length ? '' : 'disabled'}>Remove bends</button><button class="danger" data-act="del">Delete wire</button></div>`;
  }
  const plugKey = (w) => w.cableId ? w.cableId : w.id;
  function movePlug(w, port) {
    const b = comp(w.toComponentId), pins = b.pins.filter((p) => p.portId === port);
    commit(() => { for (const x of scene.wires.filter((o) => plugKey(o) === plugKey(w) && o.toComponentId === b.id)) { const role = M.end(scene, x, 'from').pin.role, t = pins.find((p) => p.role === role); if (t && x.toPinId !== t.id) { x.toPinId = t.id; delete x.toConnector; x.checked = false; if (x.status === 'verified') x.status = 'unverified'; } } });
  }
  function partHtml(c) {
    const t = V.PARTS[c.type] || V.PARTS.generic, un = c.dimensionProvenance === 'unknown', ports = new Map();
    c.pins.forEach((p) => { if (!ports.has(p.portId)) ports.set(p.portId, []); ports.get(p.portId).push(p); });
    const used = new Map(); scene.wires.forEach((w) => ['from', 'to'].forEach((e) => { if (w[e + 'ComponentId'] === c.id) used.set(w[e + 'PinId'], w); }));
    const pinRow = (p) => { const w = used.get(p.id), on = pinSel && pinSel.p === p.id; return `<button class="pin" data-act="pin" data-pin="${esc(p.id)}" aria-pressed="${!!on}"><b>${esc(p.label)}</b> <span class="muted small">${esc(p.kind.replace('_', '/'))}, ${esc(p.direction.replace('_', ' '))}, ${esc(p.voltage || 'unknown')}${p.unverified ? ', <span class="st unverified">unverified</span>' : ''}</span>${w ? `<br><span class="small">${esc(w.label)}</span>` : ''}</button>${on ? pinForm(p) : ''}`; };
    const list = [...ports].map(([k, ps]) => ports.size === 1 || ps.length === 1 ? ps.map(pinRow).join('') : `<details ${ps.some((p) => pinSel && pinSel.p === p.id) ? 'open' : ''}><summary>${esc(k)} <span class="muted small">${ps.length} pins${ps.some((p) => used.has(p.id)) ? ', in use' : ''}</span></summary>${ps.map(pinRow).join('')}</details>`).join('');
    return `<h2>${esc(c.name)}</h2><p>${un ? `<span class="st unverified">Size not measured.</span> Drawn as ${f1(c.widthMm)} × ${f1(c.heightMm)} mm.` : `<b>${f1(c.widthMm)} × ${f1(c.heightMm)} mm</b>, ${PROV[c.dimensionProvenance]}`}</p><div id="derived"></div>`
      + (stackOf(c).length > 1 ? `<p class="muted">Moves and turns as one with ${esc(stackOf(c).filter((o) => o !== c).map((o) => o.name).join(', '))}.</p>` : '')
      + inp('Name', 'name', c.name)
      + `<div class="g2">${sl('Status', 'status', M.STATUSES, c.status)}${sl('Role on the robot', 'position', [['', 'none'], 'left', 'center', 'right', 'pan', 'tilt', 'dock'], c.position)}</div>`
      + `<label class="f">Notes<textarea data-f="notes">${esc(c.notes)}</textarea></label>`
      + (c.type === 'hx53' ? `<h3>Is it really an HX-53?</h3><p class="small muted">Tick anything you can see on the module.</p>${chk('Blue potentiometer', 'looksLike.pot', c.looksLike?.pot)}${chk('Black receiver beside the clear LED', 'looksLike.rx', c.looksLike?.rx)}${chk('A pin printed OUT', 'looksLike.out', c.looksLike?.out)}` : '')
      + `<h3>Size</h3><div class="g2">${inp('Width (mm)', 'widthMm', c.widthMm, 'type="number" min="1" step="0.1"')}${inp('Height (mm)', 'heightMm', c.heightMm, 'type="number" min="1" step="0.1"')}</div>${sl('Where the size comes from', 'dimensionProvenance', M.PROVS.map((p) => [p, PROV[p]]), c.dimensionProvenance)}`
      + `<p class="small muted">${esc(t.dimNote)}</p>${t.measure ? `<p class="small"><b>To measure:</b> ${esc(t.measure)}</p>` : ''}${srcs(t)}`
      + `<h3>Height</h3><div class="g2">${inp(c.stackedOn ? 'Gap above the Pi (mm)' : 'Underside above floor (mm)', 'zMm', Math.round(c.zMm * 100) / 100, 'type="number" min="0" step="0.5"')}${sl('Where it comes from', 'zProvenance', M.PROVS.map((p) => [p, p === 'unknown' ? 'guess, not measured' : PROV[p]]), c.zProvenance)}${inp(M.known(c.thickProvenance) || !/board|dock|other/.test(c.group) ? 'Thickness (mm)' : 'Board thickness (mm)', 'thickMm', c.thickMm, 'type="number" min="0.1" step="0.1"')}${sl('Where it comes from', 'thickProvenance', M.PROVS.map((p) => [p, p === 'unknown' ? 'guess, not measured' : PROV[p]]), c.thickProvenance)}</div>${(V.HEIGHTS[c.type] || [])[3] ? `<p class="small muted">${esc(V.HEIGHTS[c.type][3])}</p>` : ''}`
      + `<h3>Placement</h3><div class="g3">${inp('X (mm)', 'xMm', Math.round(c.xMm * 100) / 100, 'type="number" step="1"')}${inp('Y (mm)', 'yMm', Math.round(c.yMm * 100) / 100, 'type="number" step="1"')}${inp('Angle (°)', 'rotationDeg', c.rotationDeg, 'type="number" step="15"')}</div><div class="row"><button data-act="step" data-d="-1" aria-label="Turn left 15 degrees">↺ 15°</button><button data-act="step" data-d="1" aria-label="Turn right 15 degrees">↻ 15°</button><button data-act="rot" data-d="-90" aria-label="Turn left 90 degrees">↺ 90°</button><button data-act="rot" data-d="90" aria-label="Turn right 90 degrees">↻ 90°</button>${t.flip ? `<button data-act="flip">${c.flipped ? 'Show front' : 'Show back'}</button>` : ''}</div>`
      + `<p class="small muted" style="margin-top:10px">Center in the ${zoneOf(c) === 'dock' ? 'Dock' : 'Robot'} area</p><div class="row"><button data-act="centre" data-x="x" ${others(c).length ? '' : 'disabled'}>Center horizontally</button><button data-act="centre" data-x="y" ${others(c).length ? '' : 'disabled'}>Center vertically</button></div>`
      + chk('Locked in place', 'locked', c.locked) + (c.type === 'fusion_hat' ? chk('Stacked on the Pi (move together)', 'stacked', c.stackedOn) : '')
      + (c.type === 'pi3b' ? sl('Edge facing the front of the robot', 'frontEdge', [['unknown', 'not confirmed'], ['top', 'GPIO header edge'], ['right', 'USB / Ethernet edge'], ['bottom', 'HDMI / power edge'], ['left', 'SD card / display edge']], c.frontEdge || 'unknown') : '')
      + `<h3>Pins</h3>${list || '<p class="muted">No pins yet.</p>'}<div class="row" style="margin-top:8px"><button data-act="addpin">Add pin</button></div>`
      + `<h3>Part</h3><div class="g2">${sl('Type', 'type', Object.entries(V.PARTS).map(([k, v]) => [k, v.name]), c.type)}${sl('Area', 'group', ['board', 'robot', 'dock', 'power', 'other'], c.group)}</div><div class="row"><button data-act="dup">Duplicate</button><button class="danger" data-act="del">Delete part</button></div>`;
  }
  const srcs = (t) => t.sources.length ? `<p class="small">Sources: ${t.sources.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a>`).join(', ')}</p>` : '';
  const pinForm = (p) => `<div class="pinform">${inp('Label', 'pin.label', p.label)}<div class="g2">${sl('Kind', 'pin.kind', M.KINDS, p.kind)}${sl('Direction', 'pin.direction', M.DIRS, p.direction)}${inp('Voltage', 'pin.voltage', p.voltage || '')}${inp('Connector', 'pin.connector', p.connector || '')}${inp('X from left (mm)', 'pin.xMm', p.xMm, 'type="number" step="0.1"')}${inp('Y from top (mm)', 'pin.yMm', p.yMm, 'type="number" step="0.1"')}</div>${chk('Not confirmed yet', 'pin.unverified', p.unverified)}${chk('Power or ground rail (many wires allowed)', 'pin.rail', p.rail)}<p class="small muted">${p.allowedKinds ? 'Accepts: ' + esc(p.allowedKinds.join(', ').replace(/_/g, '/')) + '. ' : ''}${p.forbiddenKinds ? 'Never: ' + esc(p.forbiddenKinds.join(', ').replace(/_/g, '/')) + '.' : ''}</p><label class="f">Notes<textarea data-f="pin.notes">${esc(p.notes || '')}</textarea></label><button class="danger" data-act="delpin">Delete pin</button></div>`;

  const FILTERS = { all: 'All', todo: 'Not ticked', verified: 'Verified', unverified: 'Unverified', warnings: 'Warnings', robot: 'Robot', dock: 'Dock' };
  const wireZone = (w) => [w.fromComponentId, w.toComponentId].some((id) => comp(id) && comp(id).group === 'dock') ? 'dock' : 'robot';
  function checkList() {
    const bad = new Set(issues.filter((i) => i.severity !== 'info' && i.wireId).map((i) => i.wireId));
    return scene.wires.filter((w) => ({ all: true, todo: !w.checked, verified: w.status === 'verified', unverified: w.status !== 'verified', warnings: bad.has(w.id), robot: wireZone(w) === 'robot', dock: wireZone(w) === 'dock' }[filter]));
  }
  function checkHtml() {
    const list = checkList(), groups = new Map(), done = scene.wires.filter((w) => w.checked).length;
    list.forEach((w) => { const k = comp(w.fromComponentId)?.name || 'Other'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(w); });
    return `<h2>${done} of ${scene.wires.length} wires ticked</h2><p class="muted">Tick each wire once you have seen it on the real robot.</p><div class="chips">${Object.entries(FILTERS).map(([k, v]) => `<button data-act="filter" data-k="${k}" aria-pressed="${filter === k}">${v}</button>`).join('')}</div>`
      + ([...groups].map(([g, ws]) => `<h3>${esc(g)}</h3>` + ws.map((w) => { const a = M.end(scene, w, 'from'), b = M.end(scene, w, 'to'), is = issues.find((i) => i.wireId === w.id && i.severity !== 'info'); return `<div class="item ${sel && sel.id === w.id ? 'sel' : ''}"><input type="checkbox" data-check="${esc(w.id)}" ${w.checked ? 'checked' : ''} aria-label="${esc(w.label)}"><i style="background:${esc(w.color)}"></i><button data-act="wire" data-id="${esc(w.id)}"><span class="${w.checked ? 'done' : ''}">${esc(a ? a.pin.label : '?')} → ${esc(b ? M.pinName(b) : '?')}</span> <span class="st ${w.status}">${w.status}</span>${is ? ` <span class="sev ${is.severity} small">${is.override ? 'kept anyway' : esc(is.title)}</span>` : ''}</button></div>`; }).join('')).join('') || '<p>No wires match this filter.</p>');
  }
  function warnHtml() {
    const live = issues.filter((i) => i.severity !== 'info' && !i.override), kept = issues.filter((i) => i.override), info = issues.filter((i) => i.severity === 'info' && !i.override);
    return `<h2>${live.length ? `${live.length} thing${live.length > 1 ? 's' : ''} to fix or confirm` : 'No wiring problems'}</h2>${live.map(issueHtml).join('')}${kept.length ? '<h3>Kept anyway</h3>' + kept.map(issueHtml).join('') : ''}${info.length ? '<h3>Not confirmed on the real parts</h3>' + info.map(issueHtml).join('') : ''}`;
  }
  const partsHtml = () => `<h2>Sizes and sources</h2><p class="muted">Where each part's outline and pin order come from, and what is still worth measuring.</p>` + scene.components.map((c) => { const t = V.PARTS[c.type] || V.PARTS.generic; return `<div class="part"><button class="t" data-act="part" data-id="${esc(c.id)}">${esc(c.name)}</button><p>${esc(sizeText(c))}, <span class="st ${/unknown|photo/.test(c.dimensionProvenance) ? 'unverified' : 'verified'}">${PROV[c.dimensionProvenance]}</span></p><p>${c.stackedOn ? 'Gap above the Pi' : 'Height above floor'}: ${f1(c.zMm)} mm, <span class="st ${M.known(c.zProvenance) ? 'verified' : 'unverified'}">${c.zProvenance === 'unknown' ? 'guess, measure me' : PROV[c.zProvenance]}</span></p><p class="small muted">${esc(t.dimNote)}</p>${t.measure && c.dimensionProvenance !== 'measured' ? `<p class="small"><b>To measure:</b> ${esc(t.measure)}</p>` : ''}${srcs(t)}</div>`; }).join('');

  // ---- field edits: apply while typing, one undo step per field
  let fieldBefore = null, fieldKnown = null;   // state when the field got focus: typing already updates the warning list
  function applyField(el) {
    const path = el.dataset.f, o = sel && (sel.kind === 'wire' ? wire(sel.id) : comp(sel.id)); if (!o) return false;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.type === 'number') { if (path === 'lengthMm' && v === '') { delete o.lengthMm; return true; } v = parseFloat(v); if (!isFinite(v) || (/width|height|length|thick/.test(path) && v <= 0) || (path === 'zMm' && v < 0)) return false; }
    if (path.startsWith('pin.')) { const p = o.pins.find((x) => x.id === pinSel?.p); if (!p) return false; p[path.slice(4)] = v; if (path === 'pin.direction') p.role = v === 'ground' ? 'gnd' : /^power/.test(v) ? 'vcc' : /^(a|b|mid|usb)$/.test(p.role) ? p.role : 'sig'; return true; }
    if (path.startsWith('looksLike.')) { o.looksLike = { ...o.looksLike, [path.slice(10)]: v }; return true; }
    if (path === 'widthMm' || path === 'heightMm') { const k = v / o[path], ax = path === 'widthMm' ? 'xMm' : 'yMm'; o.pins.forEach((p) => { p[ax] = Math.round(p[ax] * k * 1000) / 1000; }); o[path] = v; if (/unknown|photo/.test(o.dimensionProvenance)) { o.dimensionProvenance = 'measured'; const s = $('panel').querySelector('[data-f=dimensionProvenance]'); if (s) s.value = 'measured'; } return true; }
    if (path === 'zMm' || path === 'thickMm') { o[path] = v; const pr = path === 'zMm' ? 'zProvenance' : 'thickProvenance'; if (/unknown|photo/.test(o[pr])) { o[pr] = 'measured'; const s = $('panel').querySelector(`[data-f=${pr}]`); if (s) s.value = 'measured'; } return true; }
    if (path === 'rotationDeg') { turn(o, v - o.rotationDeg); return true; }
    if (path === 'xMm' || path === 'yMm') { const d = v - o[path]; stackOf(o).forEach((c) => { c[path] += d; }); return true; }
    if (path === 'locked') { stackOf(o).forEach((c) => { c.locked = v; }); return true; }
    if (path === 'stacked') { const pi = scene.components.find((c) => c.type === 'pi3b'); if (v && pi) { o.stackedOn = pi.id; o.zMm = V.STACK_GAP; o.zProvenance = 'unknown'; o.xMm = pi.xMm; o.yMm = pi.yMm; o.rotationDeg = 0; const r = pi.rotationDeg; pi.rotationDeg = 0; turn(pi, r); } else unstack(o); return true; }
    if (path === 'type') return retype(o, v);
    o[path] = v; if (path === 'status' && o === wire(sel.id) && v === 'verified') o.checked = o.checked; return true;
  }
  const STEP = 15;
  // The next multiple of 15 in that direction, so an odd typed angle lines up again.
  const stepTurn = (c, dir) => turn(c, (dir > 0 ? Math.floor(c.rotationDeg / STEP) + 1 : Math.ceil(c.rotationDeg / STEP) - 1) * STEP - c.rotationDeg);
  function turn(c, deg) {   // a stack turns as one, round the lower board's centre
    const g = stackOf(c), base = g.find((o) => !o.stackedOn) || c, cx = base.xMm + base.widthMm / 2, cy = base.yMm + base.heightMm / 2;
    g.forEach((o) => { const [x, y] = M.rot(o.xMm + o.widthMm / 2 - cx, o.yMm + o.heightMm / 2 - cy, deg); o.xMm = Math.round((cx + x - o.widthMm / 2) * 1e6) / 1e6; o.yMm = Math.round((cy + y - o.heightMm / 2) * 1e6) / 1e6; o.rotationDeg = ((o.rotationDeg + deg) % 360 + 360) % 360; });
  }
  const unstack = (c) => { c.zMm = M.floorZ(scene, c); delete c.stackedOn; };   // keep it where it is
  function retype(c, type) {
    const n = V.make(type), old = c.pins, custom = V.PARTS[c.type] && c.name !== V.PARTS[c.type].name;
    if (!n.pins.length) { c.type = type; return true; }
    scene.wires.forEach((w) => ['from', 'to'].forEach((e) => { if (w[e + 'ComponentId'] !== c.id) return; const p = old.find((x) => x.id === w[e + 'PinId']); const t = n.pins.find((x) => x.id === p.id) || n.pins.find((x) => x.role === p.role); w[e + 'PinId'] = t ? t.id : null; }));
    scene.wires = scene.wires.filter((w) => w.fromPinId && w.toPinId);
    Object.assign(c, { type, pins: n.pins, widthMm: n.widthMm, heightMm: n.heightMm, dimensionProvenance: n.dimensionProvenance, thickMm: n.thickMm, thickProvenance: n.thickProvenance, name: custom ? c.name : n.name }); return true;
  }
  const P = $('panel');
  P.addEventListener('focusin', (e) => { if (e.target.dataset.f) { fieldBefore = snapshot(); fieldKnown = issueKeys(); } });
  P.addEventListener('input', (e) => { const el = e.target; if (!el.dataset.f || el.tagName === 'SELECT' || el.type === 'checkbox' || el.dataset.f === 'rotationDeg') return; if (!fieldBefore) { fieldBefore = snapshot(); fieldKnown = issueKeys(); } if (applyField(el)) { issues = M.validate(scene); paint.all(); derived(); chrome(); save(true); } });
  P.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset.check) { const w = wire(el.dataset.check); commit(() => { w.checked = el.checked; }); return; }
    if (el.dataset.actChange === 'plug') { if (el.value) movePlug(wire(sel.id), el.value); return; }
    if (!el.dataset.f) return;
    const before = fieldBefore || snapshot(), known = fieldKnown || issueKeys(); applyField(el); fieldBefore = fieldKnown = null;
    commit(null, { before, known, panel: /^(type|dimensionProvenance|stacked|rotationDeg)$/.test(el.dataset.f) });
  });
  P.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return; const a = b.dataset.act, i = b.dataset.key && issues.find((x) => x.key === b.dataset.key);
    if (a === 'filter') { filter = b.dataset.k; panel(); }
    else if (a === 'wire') { select('wire', b.dataset.id, { tab: false }); reveal('wire', b.dataset.id); }
    else if (a === 'part') { select('part', b.dataset.id); reveal('part', b.dataset.id); }
    else if (a === 'fix') applyFix(i);
    else if (a === 'goto') { const k = i.wireId ? 'wire' : 'part', id = i.wireId || i.compId; select(k, id, { tab: false }); reveal(k, id); if (i.severity !== 'info' && !i.override) openPop(i, false); }
    else if (a === 'keep') { select(i.wireId ? 'wire' : 'part', i.wireId || i.compId, { tab: false }); openPop(i, false); popup.keep = true; renderPop(); }
    else if (a === 'unkeep') commit(() => { const o = i.wireId ? wire(i.wireId) : comp(i.compId); o.overrides = o.overrides.filter((x) => x !== i.override); });
    else if (a === 'color') commit(() => { wire(sel.id).color = b.dataset.c; });
    else if (a === 'straight') commit(() => { wire(sel.id).bendPointsMm = []; });
    else if (a === 'del') remove();
    else if (a === 'rot') commit(() => turn(comp(sel.id), +b.dataset.d));
    else if (a === 'step') commit(() => stepTurn(comp(sel.id), +b.dataset.d));
    else if (a === 'centre') commit(() => centre(comp(sel.id), b.dataset.x));
    else if (a === 'flip') commit(() => { const c = comp(sel.id); c.flipped = !c.flipped; });
    else if (a === 'dup') duplicate();
    else if (a === 'pin') { pinSel = pinSel && pinSel.p === b.dataset.pin ? null : { c: sel.id, p: b.dataset.pin }; panel(); paint.over(); }
    else if (a === 'addpin') { const c = comp(sel.id), id = V.uid('p'); pinSel = { c: c.id, p: id }; commit(() => c.pins.push({ id, label: 'Pin ' + (c.pins.length + 1), role: 'sig', kind: 'other', direction: 'passive', voltage: 'unknown', xMm: c.widthMm / 2, yMm: c.heightMm / 2, exit: [0, 1], portId: 'custom', portClass: 'other', connector: '', unverified: true })); }
    else if (a === 'delpin') { const c = comp(sel.id), p = pinSel.p; pinSel = null; commit(() => { c.pins = c.pins.filter((x) => x.id !== p); scene.wires = scene.wires.filter((w) => !['from', 'to'].some((k) => w[k + 'ComponentId'] === c.id && w[k + 'PinId'] === p)); }); }
  });
  function remove() {
    if (!sel) return; const { kind, id } = sel; sel = null; pinSel = null;
    commit(() => { if (kind === 'wire') scene.wires = scene.wires.filter((w) => w.id !== id); else { scene.components.forEach((c) => { if (c.stackedOn === id) unstack(c); }); scene.components = scene.components.filter((c) => c.id !== id); scene.wires = scene.wires.filter((w) => w.fromComponentId !== id && w.toComponentId !== id); } });
    say(kind === 'wire' ? 'Wire deleted. Undo brings it back.' : 'Part and its wires deleted. Undo brings them back.');
  }
  function duplicate() { const c = JSON.parse(JSON.stringify(comp(sel.id))); c.id = V.uid('c'); c.name += ' copy'; c.xMm += 12; c.yMm += 12; c.locked = false; c.overrides = []; if (c.stackedOn) unstack(c); sel = { kind: 'part', id: c.id }; commit(() => scene.components.push(c)); }
  function addPart(type) {
    const r = stage.getBoundingClientRect(), c = V.make(type, {}); let x = Math.round((r.width / 2 - view.x) / view.k - c.widthMm / 2), y = Math.round((r.height / 2 - view.y) / view.k - c.heightMm / 2);
    const clash = () => scene.components.some((o) => { const b = boxOf(o); return x < b.x1 + 12 && x + c.widthMm > b.x0 - 12 && y < b.y1 + 22 && y + c.heightMm > b.y0 - 14; });
    for (let n = 0; n < 60 && clash(); n++) y += 10;
    c.xMm = x; c.yMm = y; sel = { kind: 'part', id: c.id }; tab = 'inspect'; commit(() => scene.components.push(c)); reveal('part', c.id);
  }

  // ================================================================ menus, dialogs, files
  const ADD = Object.entries(V.PARTS).map(([k, v]) => [k, k === 'generic' ? 'Blank part' : v.name]);
  function closeMenu() { $('menu').hidden = true; }
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#menu,[data-menu]')) closeMenu(); });
  document.querySelectorAll('[data-menu]').forEach((b) => b.addEventListener('click', () => {
    const m = $('menu'), k = b.dataset.menu; if (!m.hidden && m.dataset.k === k) return closeMenu(); m.dataset.k = k;
    m.innerHTML = k === 'add' ? ADD.map(([t, n]) => `<button data-add="${t}">${esc(n)}</button>`).join('')
      : k === 'layers' ? Object.entries(LAYERS).map(([t, n]) => `<label class="c"><input type="checkbox" data-layer="${t}" ${layers[t] ? 'checked' : ''}>${n}</label>`).join('')
        : '<button data-file="json">Export scene (JSON)</button><button data-file="import">Import scene…</button><hr><button data-file="png">Export picture (PNG, 10 px/mm)</button><button data-file="svg">Export 1:1 drawing (SVG, prints full size)</button><hr><button data-file="md">Export checklist (Markdown)</button><button data-file="csv">Export checklist (CSV)</button><hr><button data-file="reset" class="danger">Reset to Vesper\'s default wiring…</button>';
    m.hidden = false; const r = b.getBoundingClientRect(); m.style.left = clamp(r.left, 8, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = r.bottom + 5 + 'px';
  }));
  $('menu').addEventListener('change', (e) => { const l = e.target.dataset.layer; if (l) { layers[l] = e.target.checked; paint.all(); save(); } });
  $('menu').addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return; closeMenu();
    if (b.dataset.add) return addPart(b.dataset.add);
    const k = b.dataset.file;
    if (k === 'json') give('vesper-wiring.json', JSON.stringify({ ...scene, layers, view, scale: { units: 'mm', note: '1 unit = 1 mm' } }, null, 1), 'application/json');
    else if (k === 'import') $('file').click();
    else if (k === 'md') give('vesper-wiring-checklist.md', checklistMd(), 'text/markdown');
    else if (k === 'csv') give('vesper-wiring-checklist.csv', checklistCsv(), 'text/csv');
    else if (k === 'svg') give('vesper-wiring-1to1.svg', sceneSvg().svg, 'image/svg+xml');
    else if (k === 'png') png().catch((x) => say('The picture could not be made: ' + x.message));
    else if (k === 'reset' && await ask('Reset to the default wiring?', 'This replaces every part, wire, tick and note with Vesper\'s starting layout. Undo can bring them back until you close the page.', [['yes', 'Reset'], ['no', 'Cancel']]) === 'yes') { sel = null; pinSel = null; commit(() => { const d = V.defaultScene(window.VESPER_DOCK_IP); scene.components = d.components; scene.wires = d.wires; }); closePop(); layers = { ...LAYERS_ON }; fit(); }
  });
  $('file').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importText(await f.text()); });
  stage.addEventListener('dragover', (e) => e.preventDefault()); stage.addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) importText(await f.text()); });
  function importText(text) {
    let s; try { s = M.parseScene(text); } catch (x) { ask('That file was not imported', x.message + '\n\nYour current scene is unchanged.', [['ok', 'Close']]); return; }
    sel = null; pinSel = null; commit(() => { scene.components = s.components; scene.wires = s.wires; }); closePop();
    if (s.layers && typeof s.layers === 'object') for (const k in LAYERS_ON) if (typeof s.layers[k] === 'boolean') layers[k] = s.layers[k];
    fit(); say(`Imported ${s.components.length} parts and ${s.wires.length} wires.`);
  }
  function ask(title, body, buttons) {
    return new Promise((ok) => { const d = $('dlg'); d.innerHTML = `<h2>${esc(title)}</h2><p style="white-space:pre-wrap">${esc(body)}</p><div class="row">${buttons.map(([k, n], i) => `<button value="${k}" class="${i ? '' : 'main'}">${esc(n)}</button>`).join('')}</div>`; let r = null; d.querySelectorAll('button').forEach((b) => { b.onclick = () => { r = b.value; d.close(); }; }); d.onclose = () => ok(r); d.showModal(); });
  }
  async function give(name, data, type) {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    if (window.claude && window.claude.use) {
      const dl = await window.claude.use('downloads').catch(() => null);
      if (dl) { try { await dl.save({ filename: name, data: blob }); } catch (e) { say('The file was not saved.'); } return; }
      if (typeof data !== 'string') return say('This view cannot save pictures.');
      const d = $('dlg'); d.innerHTML = `<h2>${esc(name)}</h2><p>This view cannot save files. Copy the text instead.</p><textarea readonly></textarea><div class="row"><button class="main">Copy</button><button>Close</button></div>`; d.querySelector('textarea').value = data; const [c, x] = d.querySelectorAll('button'); c.onclick = () => navigator.clipboard.writeText(data).then(() => { c.textContent = 'Copied'; }, () => d.querySelector('textarea').select()); x.onclick = () => d.close(); d.onclose = null; d.showModal(); return;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const md = (s) => String(s).replace(/([\\|*_`<>[\]])/g, '\\$1').replace(/\s*\n\s*/g, ' ');
  function checklistMd() {
    return '# Vesper wiring checklist\n\n' + ['robot', 'dock'].map((z) => { const ws = scene.wires.filter((w) => wireZone(w) === z); return ws.length ? `## ${z === 'robot' ? 'Robot' : 'Dock'}\n\n` + ws.map((w) => { const is = issues.filter((i) => i.wireId === w.id && i.severity !== 'info'); return `- [${w.checked ? 'x' : ' '}] ${md(ends(w))} (${w.status})${w.notes ? '. ' + md(w.notes) : ''}${is.map((i) => `\n  - ${i.override ? 'Kept anyway: ' + md(i.override.reason) : i.severity + ': ' + md(i.msg)}`).join('')}`; }).join('\n') + '\n' : ''; }).join('\n');
  }
  function checklistCsv() {
    const q = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    return [['area', 'from', 'to', 'label', 'color', 'status', 'checked', 'route_mm', 'cable_mm', 'issues', 'notes'], ...scene.wires.map((w) => { const a = M.end(scene, w, 'from'), b = M.end(scene, w, 'to'); return [wireZone(w), M.pinName(a), M.pinName(b), w.label, w.color, w.status, w.checked ? 'yes' : 'no', Math.round(M.route(scene, w).length), w.lengthMm || '', issues.filter((i) => i.wireId === w.id && i.severity !== 'info').map((i) => (i.override ? 'kept: ' : '') + i.title).join('; '), w.notes]; })].map((r) => r.map(q).join(',')).join('\r\n');
  }
  function sceneSvg() {
    const b = bounds(undefined, 22), keep = [sel, view]; sel = null; view = { ...view, k: 2.6 };   // labels sized for print
    const body = drawZones() + scene.components.filter(shown).map(drawPart).join('') + scene.wires.map(drawWire).join('') + drawPlugs() + drawLabels(2.6); [sel, view] = keep;
    const bar = `<g transform="translate(${b.x + 6} ${b.y + b.h + 7})"><path d="M0 -3V0H100V-3M50 0V-2" fill="none" stroke="#17191b" stroke-width=".6"/><text x="104" y="0" font-size="5" fill="#17191b">100 mm. Print at 100% and check this bar with a ruler.</text></g>`, h = b.h + 12;
    return { w: b.w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}mm" height="${h}mm" viewBox="${b.x} ${b.y} ${b.w} ${h}" font-family="Arial, sans-serif"><title>Vesper wiring, 1 unit = 1 mm</title>${defs}<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${h}" fill="#fff"/><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="url(#mm10)" opacity=".5"/>${body}${bar}</svg>` };
  }
  async function png() {
    const s = sceneSvg(), k = Math.min(10, Math.sqrt(16e6 / (s.w * s.h))), img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('the drawing did not load')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s.svg.replace(/width="[\d.]+mm" height="[\d.]+mm"/, `width="${s.w * k}" height="${s.h * k}"`)); });
    const c = document.createElement('canvas'); c.width = Math.round(s.w * k); c.height = Math.round(s.h * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const bytes = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/png'))).arrayBuffer());
    // pHYs chunk after IHDR (byte 33): pixels per metre, so image editors open it at true size
    const ch = new Uint8Array(21), dv = new DataView(ch.buffer), ppm = Math.round(k * 1000); dv.setUint32(0, 9); ch.set([112, 72, 89, 115], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); ch[16] = 1;
    let crc = -1; for (let i = 4; i < 17; i++) { crc ^= ch[i]; for (let j = 0; j < 8; j++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } dv.setUint32(17, ~crc >>> 0);
    await give('vesper-wiring.png', new Blob([bytes.slice(0, 33), ch, bytes.slice(33)], { type: 'image/png' }));
  }

  // ================================================================ buttons, keys, start
  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; chrome(); panel(); $('panel').scrollTop = 0; }));
  $('undo').onclick = undo; $('redo').onclick = redo; $('fit').onclick = () => on3d && v3 ? v3.look('angle') : fit();
  document.querySelectorAll('[data-dim]').forEach((b) => b.addEventListener('click', () => { if ((b.dataset.dim === '3') !== on3d) set3d(b.dataset.dim === '3'); }));
  document.querySelectorAll('[data-look]').forEach((b) => b.addEventListener('click', () => v3 && v3.look(b.dataset.look)));
  const mid = () => { const r = stage.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  $('zin').onclick = () => on3d && v3 ? v3.zoom(1.35) : zoomAt(...mid(), 1.35); $('zout').onclick = () => on3d && v3 ? v3.zoom(1 / 1.35) : zoomAt(...mid(), 1 / 1.35);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('menu').hidden) return closeMenu(); if (popup) return closePop(); pending = null; hint(); paint.over(); return; }
    if ($('dlg').open || e.target.closest('input,select,textarea')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (mod && k === 'y') { e.preventDefault(); redo(); } else if (mod) return;
    else if (k === '3') set3d(!on3d); else if (on3d && /^[wm]$/.test(k)) say('Switch to 2D to wire or measure.');
    else if (k === 'v') setTool('select'); else if (k === 'w') setTool('wire'); else if (k === 'm') setTool('measure');
    else if (k === '0') $('fit').click(); else if (k === '+' || k === '=') $('zin').click(); else if (k === '-') $('zout').click();
    else if ((k === 'delete' || k === 'backspace') && sel) { e.preventDefault(); remove(); }
    else if (sel && sel.kind === 'part') { const c = comp(sel.id), d = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
      if ((d || /^[r[\]]$/.test(k)) && c.locked) return say('This is locked in place. Untick "Locked in place" in its details to move it.');
      if (k === 'r') commit(() => turn(c, e.shiftKey ? -90 : 90)); else if (k === '[' || k === ']') commit(() => stepTurn(c, k === ']' ? 1 : -1)); else if (d && !e.target.closest('#side')) { e.preventDefault(); commit(() => stackOf(c).forEach((o) => { o.xMm += d[0]; o.yMm += d[1]; })); } }
  });
  addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  let size = null;
  const ro = new ResizeObserver(() => { const r = stage.getBoundingClientRect(); if (!r.width) return; if (!view) fit(); else if (size) { view.x += (r.width - size.w) / 2; view.y += (r.height - size.h) / 2; paint.all(); } size = { w: r.width, h: r.height }; if (on3d && v3) v3.resize(); });

  load(); issues = M.validate(scene);
  if (!view) fit(); chrome(); panel(); paint.all(); ro.observe(stage); connectCloud(); if (on3d) { on3d = false; set3d(true); }
  // Small read-only surface for the browser tests
  window.vesper = { scene: () => scene, issues: () => issues, screenOf(cid, pid) { const c = comp(cid), q = M.pinWorld(c, c.pins.find((p) => p.id === pid)), r = stage.getBoundingClientRect(); return { x: q.x * view.k + view.x + r.left, y: q.y * view.k + view.y + r.top }; }, view: () => view, v3: () => v3 };
})();
