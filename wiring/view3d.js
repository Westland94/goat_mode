// 3D view of the same scene. Read-only: it draws, orbits and reports what was clicked. Loaded on first use by app.js.
// Axes: three's x = scene x, three's z = scene y, three's y = height above the floor. All in mm.
import * as THREE from './vendor/three.module.min.js';
import { OrbitControls } from './vendor/OrbitControls.js';

// Raised shapes per part, in the part's own mm. z is above the board's top ('board') or above the underside ('body').
// ['box', x, y, w, h, z0, z1, colour, tex] - tex puts that patch of the 2D drawing on top.
// ['cyl', x, y, r, z0, z1, colour]   ['cylx', x0, x1, y, r, z, colour]   ['cyly', x, y0, y1, r, z, colour]
const METAL = '#c9ccd0', DARK = '#25282a', XH = '#f4f4ee';
const xh = (cx, cy) => ['box', cx - 3.75, cy - 3.05, 7.5, 5.9, 0, 7, XH, 1];
const dome = (cx, y, r, z, col) => ['cyly', cx, y - 3, y + 2.6, r, z, col];
const wheel = (s) => [['cylx', s < 0 ? -28.5 : 20.5, s < 0 ? -2.5 : 46.5, 11, 32.5, 11, '#303438'], ['cylx', s < 0 ? -29 : 46, s < 0 ? -28 : 47, 11, 20, 11, '#e9e9e4'], ['cylx', s < 0 ? -9 : 18, s < 0 ? 0 : 27, 11, 2.7, 11, '#f2f2ee']];
const tt = (s) => [...wheel(s), ['box', 0, 0, 18, 37, 0, 22, '#f2b51d', 1], ['cyly', 9, 37, 62, 8.4, 11, METAL], ['box', 2.5, 62, 13, 5, 3, 19, '#2b2e31'], ['cyly', 9, 67, 70, 2.3, 11, METAL]];
const SHAPES = {
  pi3b: { board: '#1d7a46', list: [['box', 69.3, 2.45, 18, 13.1, 0, 16, METAL, 1], ['box', 69.3, 20.45, 18, 13.1, 0, 16, METAL, 1], ['box', 65.6, 37.95, 21.4, 15.6, 0, 13.5, METAL, 1], ['box', 24.8, 45.4, 14.6, 12, 0, 6.5, METAL, 1], ['box', 7.1, 0.95, 50.8, 5.1, 0, 2.5, '#1b1d1f', 1],
    ['box', 6.9, 51.5, 7.6, 5.7, 0, 2.8, METAL, 1], ['box', 50.1, 43.5, 7, 12.5, 0, 6, '#222', 1], ['cyly', 53.6, 56, 59.6, 2.6, 3, '#222'], ['box', 43.6, 33.5, 2.8, 22, 0, 5.5, '#efe9d8'], ['box', 2.6, 17, 2.8, 22, 0, 5.5, '#efe9d8'], ['box', 19.9, 17.3, 14.1, 14.1, 0, 1.2, '#2b2e31', 1], ['box', 55.4, 17.8, 9.1, 9.1, 0, 1, DARK, 1]] },
  fusion_hat: { board: '#e9eeec', list: [['box', 6.98, 1.03, 51, 5.2, 0, 8.5, '#232527', 1], xh(69.74, 3.1), xh(83.28, 3.1), xh(69.74, 53.1), xh(83.28, 53.1), ['box', 66.55, 13.1, 20.1, 29.9, 0, 5, DARK, 1], ['box', 0.6, 24.91, 7.3, 9.8, 0, 6, XH, 1], ['box', 6.81, 50.09, 9, 7.3, 0, 3.2, '#cdd1d4', 1],
    ['box', 0.69, 6.72, 4.3, 6, 0, 3, '#efe9d0', 1], ['box', 47.07, 12.16, 5.4, 6.3, 0, 2.6, '#1c1e20', 1], ['box', 10.43, 10, 10.1, 10.1, 0, 4, '#dfe4e2', 1], ['box', 37.93, 12.07, 6.1, 3.5, 0, 4, XH, 1], ['box', 42.76, 34.57, 7, 7, 0, 1.2, DARK, 1], ['box', 0.6, 44.22, 3.2, 4.8, 0, 3.5, DARK],
    ['box', 33.66, 38.2, 3.2, 4.6, 0, 3, '#d9dde0', 1], ['box', 0.64, 15.98, 3.2, 4.6, 0, 3, '#d9dde0', 1], ['box', 74.31, 1.12, 4.5, 4.1, 0, 4, XH, 1], ['box', 19.68, 51.06, 7.6, 2.5, 0, 2.5, DARK, 1]] },
  ir_receiver: { board: '#20242a', list: [['box', 3.7, 1.1, 7.7, 2.6, 0, 2.5, '#111'], ['box', 4.7, 15.4, 5.6, 5.6, 0, 6, '#101214'], dome(7.5, 21, 2.5, 3, '#33383d'), ['box', 10.6, 9, 1.6, 2.4, 0, 1, '#ff5a4d']] },
  hx53: { board: '#20242a', list: [['box', 3.7, 1.1, 7.7, 2.6, 0, 2.5, '#111'], dome(7.5, 20, 2.5, 3, '#cfe8ff'), ['box', 3.2, 9.4, 3, 1.6, 0, 0.6, '#111', 1]] },
  hw201: { board: '#1c5f9e', list: [['box', 12, -1, 7.2, 7.2, 0, 9, '#2f7fd6', 1], ['cylx', -8, 0.6, 3.5, 2.5, 3, '#17191b'], ['cylx', -8, 0.6, 10.1, 2.5, 3, '#dcefff'], ['box', 13.4, 7.4, 4.2, 5, 0, 1.6, DARK, 1], ['box', 29.3, 2.6, 2.6, 7.7, 0, 2.5, '#111']] },
  esp32s3: { board: '#1c1f22', list: [['box', 3.7, 6.2, 18, 19.3, 0, 3.2, '#c3c7ca', 1], ['box', 2.9, 61.4, 9, 7.6, 0, 3.2, '#cdd1d4', 1], ['box', 13.5, 61.4, 9, 7.6, 0, 3.2, '#cdd1d4', 1], ['box', 6.6, 55, 3.4, 3, 0, 1.8, '#d9dde0', 1], ['box', 15.3, 55, 3.4, 3, 0, 1.8, '#d9dde0', 1]] },
  tt_motor_left: { list: tt(-1) }, tt_motor_right: { list: tt(1) },
  c920: { list: [['box', 11, 3, 72, 24, 14.3, 43.3, '#1d2023', 1], ['cyl', 11, 15, 12, 14.3, 43.3, '#1d2023'], ['cyl', 83, 15, 12, 14.3, 43.3, '#1d2023'], ['cyly', 47, -1.5, 3, 9, 29, '#2c3135'], ['cyly', 47, -2.5, -1.4, 6, 29, '#556a7d'], ['box', 27, 22, 40, 49, 10, 14.3, '#33383c'], ['box', 31, 60, 32, 9, 0, 10, '#22262a']] },
  battery: { list: [['cyly', 9.5, 0, 67, 9.5, 9.5, '#2380d8'], ['cyly', 27.5, 0, 67, 9.5, 9.5, '#2380d8'], ['box', 9.5, 0, 18, 67, 0, 19, '#2380d8', 1]] },
  servo: { list: [['box', 4.6, 0, 22.8, 11.8, 0, 22, '#3b8fe0', 1], ['box', 0, 0, 32.2, 11.8, 15.5, 18, '#2a78c8'], ['cyl', 21.4, 5.9, 5.6, 22, 26, '#4fa0ee'], ['box', 20.3, -8.5, 2.2, 14.4, 26, 27.6, '#ffffff'], ['cyl', 21.4, 5.9, 2.6, 26, 28.4, '#ffffff']] },
};
const PLASTIC = { sig: '#f5cf00', vcc: '#e02b20', gnd: '#26282a' };
const rad = (d) => d * Math.PI / 180;

export function create(host, app) {   // app: { M, V, PROV, scene(), sel(), layers(), issues(), shown(c), wireShown(w), pane(z), esc, onPick(kind, id), onIssue(key), onMove() }
  const { M, V } = app;
  const canvas = document.createElement('canvas'), overlay = document.createElement('div'); canvas.className = 'gl'; overlay.className = 'tags';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });   // throws without WebGL; app.js falls back to 2D
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setClearColor('#e3e7e0');
  host.append(canvas, overlay);
  const world = new THREE.Scene(), cam = new THREE.PerspectiveCamera(35, 1, 5, 8000), ctl = new OrbitControls(cam, canvas);
  ctl.maxPolarAngle = Math.PI / 2 + 0.05; ctl.minDistance = 30; ctl.maxDistance = 3000; ctl.zoomToCursor = true;
  world.add(new THREE.HemisphereLight('#ffffff', '#b9beb8', 2.3)); const sun = new THREE.DirectionalLight('#ffffff', 1.5); sun.position.set(-200, 500, 300); world.add(sun);
  const floor = new THREE.Group(), parts = new Map(), wires = new Map(), marks = new THREE.Group(); world.add(floor, marks);
  let raf = 0, size = { w: 1, h: 1 };
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderer.render(world, cam); tags(); app.onMove(); }); };
  ctl.addEventListener('change', redraw);
  const free = (o) => o.traverse((m) => { m.geometry?.dispose(); (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []).forEach((x) => x.dispose()); });
  const clear = (g) => { free(g); g.clear(); };

  // --- the 2D drawing of a part, as a texture
  const texes = new Map();
  function texture(type, w, h, detail) {
    const key = [type, detail, detail && V.PARTS[type]?.draw ? '' : w + 'x' + h].join(); if (texes.has(key)) return texes.get(key);
    const t = V.PARTS[type], own = detail && t && t.draw, W = own ? t.w : w, H = own ? t.h : h, k = Math.min(16, 1500 / Math.max(W, H)), c = document.createElement('canvas'); c.width = Math.round(W * k); c.height = Math.round(H * k);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); texes.set(key, tex);
    const img = new Image(); img.onload = () => { c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); tex.needsUpdate = true; tex.userData.ready = true; redraw(); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}" viewBox="0 0 ${W} ${H}" font-family="Arial, sans-serif">${own ? t.draw() : V.drawBox({ w: W, h: H })}</svg>`);
    return tex;
  }

  function buildPart(c, xray) {
    const t = V.PARTS[c.type] || V.PARTS.generic, own = !!t.draw, W = own ? t.w : c.widthMm, H = own ? t.h : c.heightMm, T = c.thickMm, detail = app.layers().detail, spec = SHAPES[c.type] || { board: '#d9d2c0', list: [] };
    const outer = new THREE.Group(), flip = new THREE.Group(), art = new THREE.Group(); outer.add(flip); flip.add(art);
    // part mm -> centred group: x - w/2 across, z above the underside, y - h/2 toward the viewer
    flip.position.y = T / 2; if (c.flipped) flip.rotation.z = Math.PI;
    art.position.y = -T / 2; art.scale.set(c.widthMm / W, 1, c.heightMm / H);
    const see = xray ? { transparent: true, opacity: 0.3, depthWrite: false } : {};
    const mat = (col) => new THREE.MeshLambertMaterial({ color: col, ...see }), tex = texture(c.type, W, H, detail);
    const up = spec.board ? T : 0, stretch = spec.board ? 1 : T / (V.HEIGHTS[c.type] || V.HEIGHTS.generic)[1];
    const place = (g, x, y, z, m) => { const o = new THREE.Mesh(g, m); o.position.set(x - W / 2, z, y - H / 2); art.add(o); return o; };
    const decal = (x, y, w, h, z) => {   // a patch of the drawing laid flat at height z
      const g = new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * w) / W, 1 - (y + (1 - uv.getY(i)) * h) / H);
      place(g, x + w / 2, y + h / 2, z + 0.06, new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: xray ? 0.45 : 1, depthWrite: !xray, alphaTest: 0.02 }));
    };
    if (spec.board) { place(new THREE.BoxGeometry(W, T, H), W / 2, H / 2, T / 2, mat(spec.board)); decal(0, 0, W, H, T); }
    if (detail || !spec.board) for (const [k, ...a] of spec.list) {
      if (k === 'box') { const [x, y, w, h, z0, z1, col, tx] = a, lo = up + z0 * stretch, hi = up + z1 * stretch; place(new THREE.BoxGeometry(w, hi - lo, h), x + w / 2, y + h / 2, (lo + hi) / 2, mat(col)); if (tx && detail) decal(x, y, w, h, hi); }
      else if (k === 'cyl') { const [x, y, r, z0, z1, col] = a, lo = up + z0 * stretch, hi = up + z1 * stretch; place(new THREE.CylinderGeometry(r, r, hi - lo, 36), x, y, (lo + hi) / 2, mat(col)); }
      else if (k === 'cylx') { const [x0, x1, y, r, z, col] = a; place(new THREE.CylinderGeometry(r, r, x1 - x0, 40).rotateZ(Math.PI / 2), (x0 + x1) / 2, y, up + z * stretch, mat(col)); }
      else { const [x, y0, y1, r, z, col] = a; place(new THREE.CylinderGeometry(r, r, y1 - y0, 32).rotateX(Math.PI / 2), x, (y0 + y1) / 2, up + z * stretch, mat(col)); }
    }
    // header pins: coloured plastic and a metal post each
    const pins = c.pins.filter((p) => /header/.test(p.connector || '') && p.portClass !== 'module' && c.type !== 'pi3b');
    if (pins.length && detail) {
      const base = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 2.5, 2.4), new THREE.MeshLambertMaterial(see), pins.length), post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.64, 8.5, 0.64), mat('#d9bd62'), pins.length), m = new THREE.Matrix4();
      pins.forEach((p, i) => { const x = p.xMm - c.widthMm / 2, z = p.yMm - c.heightMm / 2; base.setMatrixAt(i, m.makeTranslation(x, T + 1.25, z)); base.setColorAt(i, new THREE.Color(PLASTIC[p.role] || '#999')); post.setMatrixAt(i, m.makeTranslation(x, T + 4.25, z)); });
      const g = new THREE.Group(); g.position.y = -T / 2; g.add(base, post); flip.add(g);
    }
    outer.traverse((o) => { o.userData.part = c.id; });
    return outer;
  }

  // white wires would vanish against the floor
  const inkOf = (col) => { const c = new THREE.Color(col), l = {}; c.getHSL(l); return l.l > 0.8 ? c.setHSL(l.h, l.s, 0.62) : c; };
  function buildWire(w, r, look) {
    look = { ...look, color: inkOf(look.color) };
    const g = new THREE.Group(), v = r.pts.filter((_, i) => i % 2 === 0).map((p) => new THREE.Vector3(p.x, p.z, p.y));
    const curve = new THREE.CatmullRomCurve3(v), n = Math.min(240, v.length * 3), o = look.dim ? { transparent: true, opacity: 0.22, depthWrite: false } : {};
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, n, 0.68, 8), new THREE.MeshLambertMaterial({ color: look.color, ...o })));
    if (look.on) g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, n, 1.7, 8), new THREE.MeshBasicMaterial({ color: '#0a5fe0', transparent: true, opacity: 0.35, depthWrite: false })));
    // plug housings standing on upright headers
    for (const e of ['from', 'to']) { const { comp: c, pin: p } = M.end(app.scene(), w, e); if (!/header/.test(p.connector || '') || p.portClass === 'module') continue; const q = M.pinWorld(c, p), z = M.pinWorldZ(app.scene(), c, p), b = new THREE.Mesh(new THREE.BoxGeometry(2.3, 13.2, 2.3), new THREE.MeshLambertMaterial({ color: look.color, ...o })); b.position.set(q.x, z + (c.flipped ? 6.6 : -6.6), q.y); b.rotation.y = -rad(c.rotationDeg); g.add(b); }
    g.traverse((m) => { m.userData.wire = w.id; });
    return g;
  }

  const line = (pts, col, dashed) => { const g = new THREE.BufferGeometry().setFromPoints(pts), l = new THREE.LineSegments(g, dashed ? new THREE.LineDashedMaterial({ color: col, dashSize: 3, gapSize: 2.4 }) : new THREE.LineBasicMaterial({ color: col })); if (dashed) l.computeLineDistances(); return l; };
  const STATUS = { verified: '#1b7a3d', unverified: '#c77700', suspect: '#c81e14', planned: '#1f63c9' };

  function update() {
    const s = app.scene(), L = app.layers(), sel = app.sel();
    // floor, panes, 10 mm grid
    clear(floor);
    const zones = ['robot', 'dock'].map((z) => [z, app.pane(z)]).filter(([, p]) => p);
    for (const [z, p] of zones) { const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: z === 'dock' ? '#dbe7ef' : '#fbfcfa' })); m.position.set(p.x + p.w / 2, -0.4, p.y + p.h / 2); floor.add(m); }
    if (zones.length) {
      const x0 = Math.floor(Math.min(...zones.map(([, p]) => p.x)) / 10) * 10 - 40, x1 = Math.ceil(Math.max(...zones.map(([, p]) => p.x + p.w)) / 10) * 10 + 40, y0 = Math.floor(Math.min(...zones.map(([, p]) => p.y)) / 10) * 10 - 40, y1 = Math.ceil(Math.max(...zones.map(([, p]) => p.y + p.h)) / 10) * 10 + 40, v = [];
      for (let x = x0; x <= x1; x += 10) v.push(new THREE.Vector3(x, 0, y0), new THREE.Vector3(x, 0, y1)); for (let y = y0; y <= y1; y += 10) v.push(new THREE.Vector3(x0, 0, y), new THREE.Vector3(x1, 0, y));
      floor.add(line(v, '#c6cdc6'));
    }
    // parts: rebuilt only when their shape changes, moved otherwise
    const live = new Set();
    for (const c of s.components) if (app.shown(c)) {
      live.add(c.id); const xray = L.xray && c.type === 'fusion_hat', key = JSON.stringify([c.type, c.widthMm, c.heightMm, c.thickMm, c.flipped, L.detail, xray, c.pins.map((p) => [p.xMm, p.yMm, p.role, p.connector])]);
      let e = parts.get(c.id); if (!e || e.key !== key) { if (e) { world.remove(e.g); free(e.g); } e = { key, g: buildPart(c, xray) }; parts.set(c.id, e); world.add(e.g); }
      e.g.position.set(c.xMm + c.widthMm / 2, M.floorZ(s, c), c.yMm + c.heightMm / 2); e.g.rotation.y = -rad(c.rotationDeg); e.g.updateMatrixWorld(true);
    }
    for (const [id, e] of parts) if (!live.has(id)) { world.remove(e.g); free(e.g); parts.delete(id); }
    // wires
    live.clear();
    for (const w of s.wires) if (app.wireShown(w)) {
      const r = M.route3d(s, w); if (!r) continue; live.add(w.id);
      const on = sel?.kind === 'wire' && sel.id === w.id, look = { on, dim: sel?.kind === 'wire' && !on, color: L.colors ? w.color : STATUS[w.status] }, key = JSON.stringify([r.pts, look, w.fromPinId, w.toPinId]);
      let e = wires.get(w.id); if (!e || e.key !== key) { if (e) { world.remove(e.g); free(e.g); } e = { key, g: buildWire(w, r, look) }; wires.set(w.id, e); world.add(e.g); } e.r = r;
    }
    for (const [id, e] of wires) if (!live.has(id)) { world.remove(e.g); free(e.g); wires.delete(id); }
    // height legs (dashed while the height is a guess), standoffs, selection box
    clear(marks);
    for (const c of s.components) if (app.shown(c)) {
      const z = M.floorZ(s, c), base = M.baseOf(s, c), q = M.corners(c), known = M.heightKnown(s, c);
      if (base) { const g = new THREE.CylinderGeometry(2.4, 2.4, Math.max(0.1, c.zMm), 6); for (const [x, y] of [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]]) { const p = M.toWorld(base, x, y), m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#c9a94a' })); m.position.set(p.x, z - c.zMm / 2, p.y); marks.add(m); } }
      if (z > 1 && !base) marks.add(line(q.flatMap((p) => [new THREE.Vector3(p.x, 0, p.y), new THREE.Vector3(p.x, z, p.y)]), known ? '#7e8882' : '#d98200', !known));
      const on = sel?.kind === 'part' && sel.id === c.id;
      if (on || !known) { const T = c.thickMm, ring = (h) => q.flatMap((p, i) => [new THREE.Vector3(p.x, h, p.y), new THREE.Vector3(q[(i + 1) % 4].x, h, q[(i + 1) % 4].y)]), box = [...ring(z), ...(on ? [...ring(z + T), ...q.flatMap((p) => [new THREE.Vector3(p.x, z, p.y), new THREE.Vector3(p.x, z + T, p.y)])] : [])]; marks.add(line(box, on ? '#0a5fe0' : '#d98200', !known)); }
    }
    buildTags(); redraw();
  }

  // --- names and warning badges, as HTML so they stay sharp
  let tagList = [];
  function buildTags() {
    const s = app.scene(), L = app.layers(); tagList = [];
    if (L.labels) for (const c of s.components) if (app.shown(c) && !s.components.some((h) => h.stackedOn === c.id)) tagList.push({ id: c.id, x: c.xMm + c.widthMm / 2, y: c.yMm + c.heightMm / 2, z: M.floorZ(s, c) + c.thickMm + (M.baseOf(s, c) ? 24 : 14), html: `<span class="tag ${c.status}" data-tag="${app.esc(c.id)}">${app.esc(M.baseOf(s, c) ? 'Pi 3B under Fusion HAT+' : c.name)}</span>` });
    if (L.labels) for (const [z, n] of [['robot', 'Front of robot'], ['dock', 'Dock']]) { const p = app.pane(z); if (p) tagList.push({ x: p.x + p.w / 2, y: p.y, z: 0, html: `<span class="tag zone">${n}</span>` }); }
    if (L.warnings) { const seen = new Set(); for (const i of app.issues()) { if (i.severity === 'info' || i.override) continue; const id = i.wireId || i.compId; if (seen.has(id)) continue; seen.add(id); let p; if (i.wireId) { const e = wires.get(i.wireId); if (!e) continue; p = e.r.pts[Math.floor(e.r.pts.length / 2)]; } else { const c = M.byId(s, i.compId); if (!app.shown(c)) continue; p = { ...M.toWorld(c, 0, 0), z: M.floorZ(s, c) + c.thickMm + 3 }; } tagList.push({ x: p.x, y: p.y, z: p.z, bang: true, html: `<button class="bang ${i.severity}" data-issue3="${app.esc(i.key)}" aria-label="${app.esc(i.title)}">!</button>` }); } }
    overlay.innerHTML = tagList.map((t) => `<div>${t.html}</div>`).join(''); tagList.forEach((t, i) => { t.el = overlay.children[i]; t.w = t.el.firstChild.offsetWidth; t.h = t.el.firstChild.offsetHeight; });
  }
  // Names that would cover a badge, the selected part's name or a nearer part's name are left out until there is room.
  const hits = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const tmp = new THREE.Vector3();
  function project(x, y, z) { cam.updateMatrixWorld(); tmp.set(x, z, y).project(cam); return { x: (tmp.x + 1) / 2 * size.w, y: (1 - tmp.y) / 2 * size.h, behind: tmp.z > 1 }; }
  function tags() {
    const sel = app.sel(), used = [];
    for (const t of tagList) { t.p = project(t.x, t.y, t.z); t.rank = t.bang ? -2 : t.id && sel?.id === t.id ? -1 : t.id ? tmp.set(t.x, t.z, t.y).distanceTo(cam.position) : 1e9; }
    for (const t of [...tagList].sort((a, b) => a.rank - b.rank)) {
      const { x, y, behind } = t.p, b = [x - t.w / 2, y - t.h / 2, x + t.w / 2, y + t.h / 2], show = !behind && (t.bang || !used.some((u) => hits(u, b))); if (show) used.push(b);
      t.el.style.visibility = show ? '' : 'hidden'; t.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
  }
  overlay.addEventListener('click', (e) => { const b = e.target.closest('[data-issue3]'); if (b) app.onIssue(b.dataset.issue3); });

  // --- clicking: a wire within a few pixels wins if nothing is in front of it, else the part under the pointer
  const ray = new THREE.Raycaster();
  function pick(px, py, tol) {
    ray.setFromCamera(new THREE.Vector2(px / size.w * 2 - 1, 1 - py / size.h * 2), cam);
    const hit = ray.intersectObjects([...parts.values()].map((e) => e.g), true)[0], far = hit ? hit.distance + 4 : Infinity; let best = null, bd = tol;
    for (const [id, e] of wires) { let prev = null; for (const p of e.r.pts) { const q = project(p.x, p.y, p.z), d = tmp.set(p.x, p.z, p.y).distanceTo(cam.position); if (!q.behind && prev && d < far) { const vx = q.x - prev.x, vy = q.y - prev.y, u = Math.min(1, Math.max(0, ((px - prev.x) * vx + (py - prev.y) * vy) / (vx * vx + vy * vy || 1))), m = Math.hypot(px - prev.x - u * vx, py - prev.y - u * vy); if (m < bd) { bd = m; best = id; } } prev = q; } }
    return best ? { kind: 'wire', id: best } : hit ? { kind: 'part', id: hit.object.userData.part } : null;
  }
  let down = null, touches = 0;
  canvas.addEventListener('pointerdown', (e) => { touches++; down = touches === 1 ? { x: e.clientX, y: e.clientY } : null; });
  const lift = (e) => { touches = Math.max(0, touches - 1); if (e.type === 'pointerup' && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) { const r = canvas.getBoundingClientRect(), p = pick(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'mouse' ? 6 : 12); app.onPick(p?.kind || null, p?.id); } down = null; };
  canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);

  // --- camera
  const DIRS = { angle: [-0.45, 0.8, 0.95], top: [0, 1, 0.0005], front: [0, 0.12, -1], side: [1, 0.12, 0] };
  function box(ids) {
    const b = new THREE.Box3(); for (const [id, e] of parts) if (!ids || ids.includes(id)) b.expandByObject(e.g); if (!b.isEmpty() && !ids) b.min.y = 0; return b;
  }
  function look(name, b = box(), pad = 1.1) {   // back off until all eight corners are inside the frame
    if (b.isEmpty()) return; const c = b.getCenter(new THREE.Vector3()), d = name ? new THREE.Vector3(...DIRS[name]).normalize() : cam.position.clone().sub(ctl.target).normalize();
    const f = d.clone().negate(), right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize(), upv = new THREE.Vector3().crossVectors(right, f), tv = Math.tan(rad(cam.fov / 2)), th = tv * cam.aspect; let dist = 60;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) { const p = new THREE.Vector3(x, y, z).sub(c), depth = p.dot(d); dist = Math.max(dist, depth + Math.abs(p.dot(right)) * pad / th, depth + Math.abs(p.dot(upv)) * pad / tv); }
    ctl.target.copy(c); cam.position.copy(c).addScaledVector(d, Math.min(dist, 2900)); ctl.update(); redraw();
  }
  function reveal(kind, id) { const b = new THREE.Box3(); if (kind === 'part') b.copy(box([id])); else { const e = wires.get(id); if (!e) return; e.r.pts.forEach((p) => b.expandByPoint(new THREE.Vector3(p.x, p.z, p.y))); } if (!b.isEmpty()) look(null, b.expandByScalar(25)); }

  return {
    update, project, look, reveal,
    resize() { const r = host.getBoundingClientRect(); if (!r.width || !r.height) return; size = { w: r.width, h: r.height }; renderer.setSize(r.width, r.height, false); cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); redraw(); },
    zoom(f) { const v = cam.position.clone().sub(ctl.target); v.setLength(Math.min(2900, Math.max(35, v.length() / f))); cam.position.copy(ctl.target).add(v); ctl.update(); redraw(); },
    camera: () => [...cam.position.toArray(), ...ctl.target.toArray()].map((n) => Math.round(n * 100) / 100),
    setCamera(a) { cam.position.set(a[0], a[1], a[2]); ctl.target.set(a[3], a[4], a[5]); ctl.update(); redraw(); },
    // where a pin really is in the drawn 3D objects, for the tests
    pinAt(cid, pid) { const c = M.byId(app.scene(), cid), p = c.pins.find((q) => q.id === pid), flip = parts.get(cid).g.children[0], h = c.flipped ? c.thickMm - M.pinZ(c, p) : M.pinZ(c, p), v = flip.localToWorld(new THREE.Vector3(p.xMm - c.widthMm / 2, h - c.thickMm / 2, p.yMm - c.heightMm / 2)); return { x: v.x, y: v.z, z: v.y }; },
    underside: (cid) => parts.get(cid).g.position.y, ready: () => [...texes.values()].every((t) => t.userData.ready),
  };
}
