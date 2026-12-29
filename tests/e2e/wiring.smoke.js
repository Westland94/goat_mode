// Wiring workbench (wiring/): rule checks in node, then the acceptance tests in a real browser.
// node tests/e2e/wiring.smoke.js   (exit code 1 on failure). SHOTS=<dir> also writes screenshots.
const fs = require('fs'), path = require('path'), os = require('os');
const { openPage, REPO } = require('./harness');
const V = require(path.join(REPO, 'wiring/parts.js')), M = require(path.join(REPO, 'wiring/model.js'));

const failures = [];
function check(ok, what, got) { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` (got ${JSON.stringify(got)})`}`); if (!ok) failures.push(what); }
const near = (a, b, t = 0.05) => Math.abs(a - b) <= t;

// ---------------------------------------------------------------- rules
function rules() {
  const base = V.defaultScene();
  const loud = (s) => M.validate(s).filter((i) => i.severity !== 'info');
  check(loud(base).map((i) => i.ruleId).join() === 'battery-unconfirmed', 'default scene: the battery is the only warning', loud(base));
  // Re-land one end of a wire; expect this rule and severity; when a fix is offered, applying it must clear the wire.
  const cases = [
    ['irL_out', 'hat', 'p2_sig', 'ir-out-pwm', 'error'], ['irL_out', 'hat', 'd4_gnd', 'ir-out-power', 'error'], ['irL_out', 'hat', 'd4_vcc', 'ir-out-power', 'error'], ['irL_out', 'hat', 'a0_sig', 'ir-out-port', 'error'], ['irL_out', 'hat', 'd17_sig', 'ir-map', 'warning'],
    ['irC_vcc', 'hat', 'd27_sig', 'ir-vcc', 'error'], ['irC_vcc', 'hat', 'd27_gnd', 'ir-vcc', 'error'], ['irC_vcc', 'hat', 'p0_vcc', 'ir-vcc-5v', 'warning'], ['irR_gnd', 'hat', 'd22_vcc', 'ir-gnd', 'error'], ['irR_gnd', 'hat', 'd22_sig', 'ir-gnd', 'error'],
    ['mL1', 'hat', 'm3_a', 'motor-m3', 'error'], ['mL1', 'hat', 'm2_a', 'motor-map', 'warning'], ['mR1', 'hat', 'm1_a', 'motor-map', 'warning'], ['mR1', 'hat', 'd17_sig', 'motor-pin', 'error'], ['mR1', 'hat', 'p0_sig', 'motor-pin', 'error'], ['mR1', 'hat', 'i2c_2', 'motor-pin', 'error'],
    ['pan_sig', 'hat', 'd17_sig', 'servo-digital', 'warning'], ['pan_vcc', 'hat', 'd17_vcc', 'servo-digital', 'error'], ['pan_sig', 'hat', 'p9_sig', 'servo-shared', 'error'], ['pan_sig', 'hat', 'p2_vcc', 'servo-column', 'error'], ['tilt_sig', 'hat', 'p3_sig', 'servo-map', 'warning'],
    ['hx_dat', 'esp', 'io13', 'hx-gpio13', 'warning'], ['hx_dat', 'esp', 'io12', 'hx-gpio', 'warning'], ['hx_vcc', 'esp', 'gnd_l22', 'hx-power', 'error'], ['hx_gnd', 'esp', '5vin_l21', 'hx-power', 'error'],
    ['bat_vcc', 'hat', 'bat_1', 'battery-order', 'error'], ['bat_vcc', 'hat', 'd17_vcc', 'battery-port', 'error'], ['cam_usb', 'hat', 'usbc', 'hat-usbc', 'error'], ['cam_usb', 'esp', 'usb_l', 'usb-port', 'error'], ['chg_usb', 'pi', 'h1', 'supply-mismatch', 'error'], ['chg_usb', 'pi', 'h7', 'over-voltage', 'error'],
  ];
  for (const [id, c, p, rule, sev] of cases) {
    const s = V.defaultScene(), w = s.wires.find((x) => x.id === id); w.toComponentId = c; w.toPinId = p;
    const i = M.validate(s).find((x) => x.wireId === id && x.ruleId === rule);
    check(i && i.severity === sev, `rule ${rule}: ${id} -> ${p} is ${sev === 'error' ? 'an error' : 'a warning'}`, M.validate(s).filter((x) => x.wireId === id).map((x) => x.ruleId));
    if (i && i.fix) { for (const f of i.fix) { const x = s.wires.find((y) => y.id === f.wireId); x[f.end + 'ComponentId'] = f.compId; x[f.end + 'PinId'] = f.pinId; } const left = loud(s).filter((x) => x.wireId === id && x.severity === 'error'); check(!left.length, `  fix for ${rule} clears it`, left.map((x) => x.ruleId)); }
  }
  const wire = (from, to) => { const s = V.defaultScene(); s.wires.push({ id: 'x', fromComponentId: from[0], fromPinId: from[1], toComponentId: to[0], toPinId: to[1], label: 'x', color: '#222222', status: 'planned', notes: '', bendPointsMm: [], overrides: [], checked: false }); return M.validate(s).filter((i) => i.wireId === 'x').map((i) => i.ruleId); };
  check(wire(['esp', 'usb_l'], ['hat', 'usbc']).includes('hat-usbc'), 'rule hat-usbc: ESP32 powered from the HAT charging port', wire(['esp', 'usb_l'], ['hat', 'usbc']));
  check(wire(['irL', 'out'], ['irC', 'out']).includes('two-outputs'), 'rule two-outputs', wire(['irL', 'out'], ['irC', 'out']));
  check(wire(['pi', 'h2'], ['pi', 'h7']).length > 0 && wire(['pi', 'h2'], ['esp', 'gnd_l22']).includes('power-ground'), 'rule power-ground', wire(['pi', 'h2'], ['esp', 'gnd_l22']));
  check(wire(['esp', '5vin_l21'], ['esp', '3v3_l1']).length > 0 && wire(['pi', 'h2'], ['esp', '3v3_l1']).includes('supply-mismatch'), 'rule supply-mismatch', wire(['pi', 'h2'], ['esp', '3v3_l1']));
  check(wire(['irL', 'gnd'], ['hat', 'd27_gnd']).includes('shared-pin'), 'rule shared-pin', wire(['irL', 'gnd'], ['hat', 'd27_gnd']));
  { const s = V.defaultScene(); s.wires = s.wires.filter((w) => w.id !== 'irL_out'); check(M.validate(s).some((i) => i.ruleId === 'unconnected' && i.compId === 'irL'), 'rule unconnected'); }
  { const s = V.defaultScene(); s.wires.find((w) => w.id === 'irL_out').lengthMm = 30; check(M.validate(s).some((i) => i.ruleId === 'too-short'), 'rule too-short'); }
  { const s = V.defaultScene(); const c = s.components.find((x) => x.id === 'irL'); c.xMm = 140; c.yMm = 165; check(M.validate(s).some((i) => i.ruleId === 'overlap' && i.compId === 'irL'), 'rule overlap'); }
  { const s = V.defaultScene(); const w = s.wires.find((x) => x.id === 'bat_gnd'); s.wires.filter((x) => x.cableId === 'bat').forEach((x) => { x.status = 'verified'; }); check(w && !M.validate(s).some((i) => i.ruleId === 'battery-unconfirmed'), 'battery warning clears once its wires are verified'); }
  // geometry against the makers' drawings
  const pin = (t, id) => V.PARTS[t].pins.find((p) => p.id === id);
  check(near(pin('pi3b', 'h3').xMm - pin('pi3b', 'h1').xMm, 2.54, 0.02) && near(pin('fusion_hat', 'd27_sig').xMm - pin('fusion_hat', 'd22_sig').xMm, 2.54, 0.06), 'header pitch is 2.54 mm on the Pi and the HAT rows');
  check(['d22', 'd27', 'd4', 'd17'].every((d, i, a) => !i || pin('fusion_hat', d + '_sig').xMm > pin('fusion_hat', a[i - 1] + '_sig').xMm) && pin('fusion_hat', 'd4_sig').yMm < pin('fusion_hat', 'd4_vcc').yMm && pin('fusion_hat', 'd4_vcc').yMm < pin('fusion_hat', 'd4_gnd').yMm, 'HAT digital block: 22, 27, 4, 17 across; SIG, 3V3, GND from inside to edge');
  const e = ['io13', 'io14', '5vin_l21', 'gnd_l22'].map((id) => pin('esp32s3', id).yMm); check(e.every((y, i) => !i || near(y - e[i - 1], 2.54, 0.02)), 'ESP32 edge runs 13, 14, 5Vin, GND with no gaps', e);
  { const v1 = JSON.parse(JSON.stringify(base)); v1.schema = 1; v1.components.forEach((c) => { c.locked = true; }); const m = M.parseScene(v1); check(m.schema === 3 && m.components.filter((c) => !c.locked).map((c) => c.id).join() === 'pi,hat', 'version 1 scenes load with only the Pi/HAT stack unlocked', m.components.filter((c) => !c.locked).map((c) => c.id)); }
  { // heights
    const old = JSON.parse(JSON.stringify(base)); old.schema = 2; old.components.forEach((c) => { delete c.zMm; delete c.thickMm; delete c.zProvenance; delete c.thickProvenance; c.notes = 'n ' + c.id; }); old.wires[3].checked = true; old.components[1].locked = true;
    const m = M.parseScene(JSON.parse(JSON.stringify(old))), strip = (s) => JSON.stringify([s.components.map((c) => [c.id, c.xMm, c.yMm, c.rotationDeg, c.locked, c.notes]), s.wires.map((w) => [w.id, w.fromPinId, w.toPinId, w.checked, w.bendPointsMm])]);
    check(m.schema === 3 && strip(m) === strip(old) && m.components.every((c, i) => c.zMm === base.components[i].zMm && c.thickMm > 0 && c.zProvenance === 'unknown'), 'version 2 scene gains guessed heights and keeps everything else');
    const S = V.defaultScene(), c = (id) => M.byId(S, id), w = (id) => S.wires.find((x) => x.id === id);
    check(S.wires.every((x) => M.route3d(S, x).length >= M.route(S, x).length - 0.3), 'height never shortens a wire', S.wires.map((x) => M.route3d(S, x).length - M.route(S, x).length));
    check(near(M.floorZ(S, c('hat')), c('pi').zMm + c('pi').thickMm + 17), 'the HAT height counts up from the Pi');
    const l0 = M.route(S, w('irL_out')).length; w('irL_out').lengthMm = l0 + 2; c('irL').zMm = 0; const short = () => M.validate(S).some((i) => i.wireId === 'irL_out' && i.ruleId === 'too-short');
    check(!short(), 'guessed heights do not raise a too-short warning'); for (const id of ['pi', 'hat', 'irL']) { c(id).zProvenance = c(id).thickProvenance = 'measured'; } check(short(), 'measured heights do');
    const e = M.end(S, w('irL_out'), 'from'), g = M.end(S, w('irL_out'), 'to'); e.comp.zMm += M.pinWorldZ(S, g.comp, g.pin) - M.pinWorldZ(S, e.comp, e.pin); check(near(M.route3d(S, w('irL_out')).length, M.route(S, w('irL_out')).length, 0.3), 'level ends give the flat length');
    c('irL').xMm = 140; c('irL').yMm = 165; const o = M.validate(S).find((i) => i.ruleId === 'overlap'); check(o && /mm between them|same height/.test(JSON.stringify(o)), 'overlap states the measured gap', o);
  }
  const bad = [['{', /not valid JSON/], ['{}', /not a Vesper/], [JSON.stringify({ ...base, schema: 99 }), /version 99/], [JSON.stringify({ ...base, wires: [{ ...base.wires[0], toPinId: 'nope' }] }), /not in the file/]];
  for (const [t, re] of bad) { let m = ''; try { M.parseScene(t); } catch (x) { m = x.message; } check(re.test(m), `bad import explained: ${re.source}`, m); }
}

// ---------------------------------------------------------------- browser
async function ui() {
  const open = (o) => openPage('/wiring/', { acceptDownloads: true, ...o });
  const { page, logs, close } = await open(); const shot = async (n) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); };
  page.setDefaultTimeout(6000); await page.waitForFunction(() => window.vesper);
  const at = (c, p) => page.evaluate(([a, b]) => window.vesper.screenOf(a, b), [c, p]);
  const scene = () => page.evaluate(() => JSON.parse(JSON.stringify(window.vesper.scene())));
  const W = async (id) => (await scene()).wires.find((w) => w.id === id), C = async (id) => (await scene()).components.find((c) => c.id === id);
  const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); };
  const pop = () => page.evaluate(() => document.getElementById('pop').hidden ? null : document.getElementById('pop').textContent);
  const reload = async () => { await page.waitForTimeout(250); await page.reload(); await page.waitForFunction(() => window.vesper); };
  const pickWire = async (id) => { await page.click('[data-tab=check]'); await page.click('[data-act=filter][data-k=all]'); await page.click(`[data-act=wire][data-id=${id}]`); };
  const pickPart = async (id) => { await page.click('[data-tab=parts]'); await page.click(`[data-act=part][data-id=${id}]`); };
  await shot('01-default');

  // 1 relative scale, grid, scale bar
  const k = (await page.evaluate(() => window.vesper.view())).k, h = [await at('pi', 'h1'), await at('pi', 'h39')];
  check(near(h[1].x - h[0].x, 19 * 2.54 * k, 0.5), '1 Pi header spans 48.26 mm at the current zoom', h);
  const bar = await page.evaluate(() => ({ px: document.querySelector('#scale i').getBoundingClientRect().width, mm: +document.getElementById('scale').dataset.mm, grid: document.querySelectorAll('#gGrid rect').length }));
  check(near(bar.px, bar.mm * k, 0.6) && bar.grid > 0, '1 scale bar matches the zoom and the grid is drawn', bar);
  const s0 = await scene(); const pi = s0.components.find((c) => c.id === 'pi'), hat = s0.components.find((c) => c.id === 'hat');
  check(pi.xMm === hat.xMm && pi.yMm === hat.yMm && pi.widthMm === 85 && pi.heightMm === 56, '1 the HAT sits on the Pi, holes aligned');
  // 2 provenance
  await page.click('[data-tab=parts]'); const parts = await page.$$eval('.part', (l) => l.map((e) => e.textContent));
  check(parts.length === 14 && parts.every((t) => /manufacturer|datasheet|measured|estimated/.test(t)) && parts.filter((t) => /not measured/.test(t)).length === 6, '2 all 14 parts show a size and its source; 6 say "not measured"', parts.map((t) => t.slice(0, 80)));
  // 3-5 default wiring
  const to = (id) => { const w = s0.wires.find((x) => x.id === id); return `${w.toComponentId}.${w.toPinId}`; };
  check([to('mL1'), to('mL2'), to('mR1'), to('mR2')].join() === 'hat.m1_a,hat.m1_b,hat.m0_a,hat.m0_b', '3 left motor on M1, right motor on M0');
  check(['L4', 'C27', 'R22'].every((x) => ['gnd:gnd', 'vcc:vcc', 'out:sig'].every((m) => { const [a, b] = m.split(':'); return to(`ir${x[0]}_${a}`) === `hat.d${x.slice(1)}_${b}`; })), '4 receivers on GPIO4 / 27 / 22 in the right columns');
  check([to('hx_dat'), to('hx_vcc'), to('hx_gnd')].join() === 'esp.io14,esp.5vin_l21,esp.gnd_l22', '5 HX-53 on GPIO14, 5Vin, GND');

  // 6 drag a part
  await pickWire('irR_out'); await page.click('[data-tab=inspect]'); const len0 = await page.textContent('#len'); await page.click('#fit');
  const c0 = await C('irR'), p0 = await at('irR', 'out'); await drag({ x: p0.x - 2, y: p0.y + 14 * k }, { x: p0.x + 30 * k, y: p0.y + 24 * k });
  const c1 = await C('irR'), p1 = await at('irR', 'out');
  const endOf = (id) => page.evaluate((w) => { const d = document.querySelector(`[data-wire="${w}"] path`).getAttribute('d'); return d.match(/^M([\d.-]+) ([\d.-]+)/).slice(1).map(Number); }, id);
  const worldPin = (c, id) => M.pinWorld(c, c.pins.find((p) => p.id === id));
  check(c1.xMm !== c0.xMm && p1.x > p0.x + 20, '6 dragging moves the part', [c0.xMm, c1.xMm]);
  let e = await endOf('irR_out'), q = worldPin(c1, 'out'); check(near(e[0], q.x) && near(e[1], q.y), '6 its wires follow', [e, q]);
  await pickWire('irR_out'); await page.click('[data-tab=inspect]'); check(await page.textContent('#len') !== len0, '6 the drawn length updates', len0);
  // 7 rotate
  await pickPart('irR'); await page.click('[data-act=rot][data-d="90"]'); const c2 = await C('irR'); e = await endOf('irR_out'); q = worldPin(c2, 'out');
  check(c2.rotationDeg === 90 && near(e[0], q.x) && near(e[1], q.y) && !near(q.x, worldPin(c1, 'out').x, 1), '7 after a 90 degree turn the wire still ends on OUT', [c2.rotationDeg, e, q]);
  await page.click('[data-act=flip]'); const cf = await C('irR'); e = await endOf('irR_out'); q = worldPin(cf, 'out'); check(cf.flipped && near(e[0], q.x) && near(e[1], q.y), '7 the back view mirrors the pins and wires follow'); await shot('02-flipped');
  await page.click('#undo'); await page.click('#undo'); check((await C('irR')).rotationDeg === 0, 'undo steps back through the edits');
  // 15 degree steps: buttons, keys, drag handle, typed angles, and the locked stack
  const deg = async (id) => (await C(id)).rotationDeg, follows = async () => { const a = await endOf('irR_out'), b = worldPin(await C('irR'), 'out'); return near(a[0], b.x) && near(a[1], b.y); };
  await page.click('[data-act=step][data-d="1"]'); await page.click('[data-act=step][data-d="1"]'); check(await deg('irR') === 30 && await follows(), 'two 15 degree clicks give 30, wires follow', await deg('irR'));
  await page.fill('[data-f=rotationDeg]', '37'); await page.press('[data-f=rotationDeg]', 'Tab'); await page.click('[data-act=step][data-d="1"]'); check(await deg('irR') === 45, 'from a typed 37, a step lands on 45', await deg('irR'));
  await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('['); await page.keyboard.press('['); await page.keyboard.press('['); await page.keyboard.press('['); check(await deg('irR') === 345, 'the [ key steps back past zero', await deg('irR')); await page.keyboard.press(']');
  const grip = await page.evaluate(() => { const r = document.querySelector('[data-h=rot]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }), cR = await C('irR'), vw = await page.evaluate(() => { const v = window.vesper.view(), r = document.getElementById('stage').getBoundingClientRect(); return { ...v, l: r.left, t: r.top }; });
  const mid = { x: (cR.xMm + cR.widthMm / 2) * vw.k + vw.x + vw.l, y: (cR.yMm + cR.heightMm / 2) * vw.k + vw.y + vw.t }, rad = mid.y - grip.y, an = 52 * Math.PI / 180;
  await drag(grip, { x: mid.x + Math.sin(an) * rad, y: mid.y - Math.cos(an) * rad }); check(await deg('irR') === 45 && await follows(), 'dragging the handle 52 degrees snaps to 45', await deg('irR')); await shot('07-rotate');
  await page.click('#undo'); check(await deg('irR') === 0, 'one undo reverts the whole handle drag', await deg('irR'));
  // the Pi and HAT as one unit
  const together = async () => { const a = await C('pi'), b = await C('hat'), x = worldPin(a, 'h1'), y = M.toWorld(b, 8.37, 4.77); return near(x.x, y.x, 0.02) && near(x.y, y.y, 0.02) && a.rotationDeg === b.rotationDeg; };
  const spot = async (lx, ly) => { const c = await C('hat'), q2 = M.toWorld(c, lx, ly), v = await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { ...window.vesper.view(), l: r.left, t: r.top }; }); return { x: q2.x * v.k + v.x + v.l, y: q2.y * v.k + v.y + v.t }; };
  const wiresOk = async () => { const sc = await scene(), hatC = sc.components.find((x) => x.id === 'hat'), piC = sc.components.find((x) => x.id === 'pi'); const last = (id) => page.evaluate((w) => document.querySelector(`[data-wire="${w}"] path`).getAttribute('d').match(/([\d.-]+) ([\d.-]+)$/).slice(1).map(Number), id); const a = await last('irL_out'), b = await last('cam_usb'), qa = worldPin(hatC, 'd4_sig'), qb = worldPin(piC, 'usb_a_up'); return near(a[0], qa.x) && near(a[1], qa.y) && near(b[0], qb.x) && near(b[1], qb.y); };
  await pickPart('hat'); const h0 = await C('hat'), g0 = await spot(46, 33); await drag(g0, { x: g0.x + 40, y: g0.y - 30 }); let h1 = await C('hat');
  check(h1.xMm > h0.xMm + 5 && h1.yMm < h0.yMm - 5 && await together() && await wiresOk(), 'dragging the HAT carries the Pi and the wires on both', [h0.xMm, h1.xMm]);
  const g1 = await spot(44.25, 28), gr = await page.evaluate(() => { const r = document.querySelector('[data-h=rot]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }), R = g1.y - gr.y;
  await drag(gr, { x: g1.x + R * Math.sin(Math.PI / 6), y: g1.y - R * Math.cos(Math.PI / 6) }); h1 = await C('hat'); check(h1.rotationDeg === 30 && await together() && await wiresOk(), 'turning the HAT with its handle turns the Pi too', h1.rotationDeg); await shot('08-stack');
  const g2 = await spot(46, 33); await drag(g2, { x: g2.x - 30, y: g2.y + 20 }); check(await together() && await wiresOk(), 'they still move as one while turned');
  await page.click('#undo'); await page.click('#undo'); await page.click('#undo'); check(near((await C('hat')).xMm, h0.xMm) && near((await C('pi')).xMm, h0.xMm) && await together(), 'undo returns both');
  // centering in the area's pane, measured against the pane as drawn afterwards
  const off = async (ids, z) => { const cs = await Promise.all(ids.map(C)), pts = cs.flatMap(M.corners), m = (k3) => (Math.min(...pts.map((p) => p[k3])) + Math.max(...pts.map((p) => p[k3]))) / 2; const r = await page.evaluate((a) => { const e2 = document.querySelector(`[data-pane=${a}]`), g3 = (n2) => +e2.getAttribute(n2); return [g3('x') + g3('width') / 2, g3('y') + g3('height') / 2]; }, z); return [m('x') - r[0], m('y') - r[1]]; };
  for (const [id, ids, z] of [['irR', ['irR'], 'robot'], ['motL', ['motL'], 'robot'], ['hat', ['pi', 'hat'], 'robot'], ['hx', ['hx'], 'dock']]) {
    await pickPart(id); const b0 = await C(id); await page.click('[data-act=centre][data-x=x]'); const b1 = await C(id), o1 = await off(ids, z); await page.click('[data-act=centre][data-x=y]'); const o2 = await off(ids, z);
    check(near(o1[0], 0, 0.01) && near(b1.yMm, b0.yMm) && near(o2[0], 0, 0.01) && near(o2[1], 0, 0.01), `${id} centers horizontally, then vertically, in the ${z} pane`, [o1, o2]); if (id === 'hat') { check(await together() && await wiresOk(), 'centering keeps the Pi and HAT together, wires attached'); await shot('09-center'); }
    await page.click('#undo'); await page.click('#undo'); check(near((await C(id)).xMm, b0.xMm) && near((await C(id)).yMm, b0.yMm), `  undo puts ${id} back`);
  }
  await pickPart('hat'); await page.check('[data-f=locked]'); check((await C('pi')).locked && (await C('hat')).locked, 'locking covers both boards'); check(!(await page.$('[data-h=rot]')), 'a locked board has no turn handle'); for (let i = 0; i < 24; i++) await page.click('[data-act=step][data-d="1"]'); { const a = await C('pi'), b = await C('hat'); check(a.rotationDeg === 0 && b.rotationDeg === 0 && near(a.xMm, b.xMm, 0.001) && near(a.yMm, b.yMm, 0.001), 'a full circle of 15 degree steps keeps the HAT aligned on the Pi', [a.xMm, b.xMm]); }
  // 8 pin to pin
  await pickPart('hat'); const n0 = (await scene()).wires.length; await drag(await at('hat', 'd17_sig'), await at('hat', 'i2c_2')); let s = await scene();
  check(s.wires.length === n0 + 1 && [s.wires[n0].fromPinId, s.wires[n0].toPinId].sort().join() === 'd17_sig,i2c_2', '8 dragging pin to pin adds a wire', s.wires.length); await page.click('#undo');
  // 9 receiver OUT to a servo port, by dragging the wire's end
  await pickWire('irL_out'); await drag(await at('hat', 'd4_sig'), await at('hat', 'p3_sig')); let t = await pop(); await shot('03-ir-popup');
  check(/Error/.test(t) && /servo\/PWM/.test(t) && /GPIO4 SIG/.test(t) && /Fix it/.test(t) && /Undo wire/.test(t), '9 receiver OUT on P3 opens the error with a fix', t);
  check(await page.evaluate(() => !!document.querySelector('[data-issue^="ir-out-pwm"]')), '9 a red badge sits on the wire');
  await page.click('[data-pop=fix]'); check((await W('irL_out')).toPinId === 'd4_sig' && !(await pop()), '9 Fix it returns OUT to GPIO4 SIG', (await W('irL_out')).toPinId);
  await drag(await at('hat', 'd4_sig'), await at('hat', 'p3_sig')); await page.click('[data-pop=undo]'); check((await W('irL_out')).toPinId === 'd4_sig', '9 Undo wire puts it back');
  // 10 left motor to M3
  await pickWire('mL1'); await drag(await at('hat', 'm1_a'), await at('hat', 'm3_a')); t = await pop(); check(/M3/.test(t) && /old teleop/.test(t) && (await W('mL1')).toPinId === 'm3_a', '10 left motor on M3 opens the motor map popup', t);
  // 12 keep anyway
  await page.click('[data-pop=keep]'); check(await page.isDisabled('[data-pop=keep-save]'), '12 a reason is required'); await page.fill('#keep-why', 'Testing <b>M3</b>'); await page.click('[data-pop=keep-save]');
  await reload(); const o = (await W('mL1')).overrides; check(o.length === 1 && o[0].reason === 'Testing <b>M3</b>' && o[0].ruleId === 'motor-m3', '12 the override survives a reload', o);
  await page.click('[data-tab=warn]'); check(/Kept anyway[\s\S]*Testing <b>M3<\/b>/.test(await page.textContent('#panel')), '12 it is listed as kept, with the reason (as text)');
  // 11 HW-201 as the transmitter, three ways
  await page.click('[data-menu=add]'); await page.click('[data-add=hw201]'); const hw = (await scene()).components.find((c) => c.type === 'hw201');
  await page.click('#fit'); await page.click('[data-tool=wire]'); for (const [c, p] of [[hw.id, 'out'], ['esp', 'io14']]) { const z = await at(c, p); await page.mouse.click(z.x, z.y); }
  t = await pop(); check(/HW-201 used as the dock transmitter/.test(t) && /blue potentiometer/.test(t) && /black receiver/.test(t), '11 HW-201 OUT on GPIO14 opens the identification popup', t); await shot('04-hw201'); await page.click('[data-pop=undo]'); await page.click('[data-tool=select]');
  await pickPart(hw.id); await page.fill('[data-f=name]', 'HX-53 beacon'); await page.press('[data-f=name]', 'Tab'); check(/HW-201/.test(await pop()), '11 naming an HW-201 as the HX-53 opens it too', await pop()); await page.click('[data-pop=close]');
  await pickPart('hx'); await page.check('[data-f="looksLike.pot"]'); check(/HW-201/.test(await pop()), '11 ticking "blue potentiometer" on the HX-53 opens it too', await pop()); await page.click('[data-pop=close]');
  // 13 checklist, 14 field edits
  await page.click('[data-tab=check]'); await page.click('[data-act=filter][data-k=all]'); await page.check('[data-check=irC_out]');
  await pickWire('irC_out'); await page.click('[data-tab=inspect]'); await page.fill('[data-f=label]', 'Centre signal'); await page.selectOption('[data-f=status]', 'suspect'); await page.fill('[data-f=notes]', 'loose "crimp" <x>'); await page.press('[data-f=notes]', 'Tab');
  await pickPart('irC'); await page.fill('[data-f=widthMm]', '18'); await page.press('[data-f=widthMm]', 'Tab'); await reload();
  let w = await W('irC_out'), c = await C('irC'); check(w.checked === true, '13 the tick survives a reload');
  check(w.label === 'Centre signal' && w.status === 'suspect' && w.notes === 'loose "crimp" <x>' && c.widthMm === 18 && c.dimensionProvenance === 'measured', '14 label, status, notes and size survive a reload', [w, c.widthMm, c.dimensionProvenance]);
  check(near(c.pins.find((p) => p.id === 'out').xMm, (5 + 5.08) * 18 / 15, 0.01), '14 pins rescale with the part', c.pins.map((p) => p.xMm));
  await page.click('[data-tab=check]'); await page.click('[data-act=filter][data-k=dock]'); check((await page.$$('.item')).length === 3, 'the dock filter lists 3 wires');
  // 15 measure
  await page.click('#fit'); await page.click('[data-tool=measure]'); for (const p of ['h1', 'h39']) { const z = await at('pi', p); await page.mouse.click(z.x, z.y); }
  check(/^48\.3 mm/.test(await page.textContent('#hint')), '15 measuring header pin 1 to 39 gives 48.3 mm', await page.textContent('#hint')); await shot('05-measure'); await page.click('[data-tool=select]');
  // 16 export, import, reset; 17
  const save = async (kind) => { await page.click('[data-menu=file]'); const [d] = await Promise.all([page.waitForEvent('download'), page.click(`[data-file=${kind}]`)]); const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vw-')), d.suggestedFilename()); await d.saveAs(f); return f; };
  const reset = async () => { await page.click('[data-menu=file]'); await page.click('[data-file=reset]'); await page.click('#dlg button[value=yes]'); await page.waitForFunction(() => document.getElementById('undo').disabled === false && !document.getElementById('dlg').open); await page.waitForTimeout(80); };
  const kept = await scene(), f = await save('json');
  await reset(); s = await scene(); const d = V.defaultScene(); check(JSON.stringify([s.components, s.wires]) === JSON.stringify([d.components, d.wires]), '17 reset restores the default scene');
  await page.setInputFiles('#file', f); await page.waitForFunction((n) => window.vesper.scene().components.length === n, kept.components.length); s = await scene();
  const norm = (x) => JSON.stringify(x, (k2, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([kk, vv]) => !(kk === 'overrides' && !vv.length)).sort()) : v);
  check(norm([s.components, s.wires]) === norm([kept.components, kept.wires]), '16 export then import restores the same scene');
  const junk = path.join(os.tmpdir(), 'vw-bad.json'); fs.writeFileSync(junk, '{"components":[],"wires":[{"id":"a"}]}'); await page.setInputFiles('#file', junk); await page.waitForSelector('#dlg[open]'); check(/not in the file/.test(await page.textContent('#dlg')), '16 a bad file is refused with the reason'); await page.click('#dlg button');
  const b = fs.readFileSync(await save('png')); check(b.toString('latin1', 1, 4) === 'PNG' && b.toString('latin1', 37, 41) === 'pHYs' && b.readUInt32BE(41) >= 8000, 'PNG carries its scale', b.readUInt32BE(41));
  check(await page.evaluate(async (d64) => { const i = new Image(); i.src = 'data:image/png;base64,' + d64; await i.decode(); return i.width > 1000; }, b.toString('base64')), 'the PNG decodes (its scale block is well formed)');
  const sv = fs.readFileSync(await save('svg'), 'utf8'), m = sv.match(/width="([\d.]+)mm" height="([\d.]+)mm" viewBox="\S+ \S+ ([\d.]+) ([\d.]+)"/); check(m && m[1] === m[3] && m[2] === m[4], 'SVG is 1 unit = 1 mm', m && m.slice(1));
  check(/- \[x\] .*Center IR receiver OUT/.test(fs.readFileSync(await save('md'), 'utf8')) && fs.readFileSync(await save('csv'), 'utf8').split('\r\n').length === kept.wires.length + 1, 'checklist exports as Markdown and CSV');
  // moving a whole plug
  await reset(); await pickWire('pan_sig'); await page.click('[data-tab=inspect]'); await page.selectOption('[data-act-change=plug]', 'P0'); s = await scene(); check(['sig', 'vcc', 'gnd'].every((r) => s.wires.find((x) => x.id === 'pan_' + r).toPinId === 'p0_' + r) && /mapped to P2/.test(await pop()), 'a 3-wire plug moves as one, and is checked', await pop());
  check(logs.length === 0, '19 no console messages or page errors', logs); await close();

  // 18 phone, touch
  await view3d(open);
  const ph = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const pg = ph.page; await pg.waitForFunction(() => window.vesper);
  for (const tab of ['check', 'warn', 'parts', 'inspect']) { await pg.tap(`[data-tab=${tab}]`); const wd = await pg.evaluate(() => [document.documentElement.scrollWidth, document.getElementById('panel').scrollWidth - document.getElementById('panel').clientWidth]); check(wd[0] <= 390 && wd[1] <= 0, `18 phone: no sideways overflow on ${tab}`, wd); }
  const tapAt = async (c3, p3) => { const z = await pg.evaluate(([a, b2]) => window.vesper.screenOf(a, b2), [c3, p3]); await pg.touchscreen.tap(z.x, z.y); };
  await pg.tap('[data-tab=check]'); await pg.tap('[data-act=wire][data-id=irL_out]'); for (let i = 0; i < 1; i++) await pg.tap('#zin');
  const n = () => pg.evaluate(() => window.vesper.scene().wires.find((x) => x.id === 'irL_out').toPinId);
  await tapAt('hat', 'd4_sig'); await tapAt('hat', 'p3_sig'); check(await n() === 'p3_sig' && await pg.isVisible('#pop'), '18 phone: tap the wire end, tap a pin, and the warning opens', await n()); if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, '06-phone.png') });
  const inside = await pg.evaluate(() => { const a = document.getElementById('pop').getBoundingClientRect(), b2 = document.getElementById('stage').getBoundingClientRect(); return a.left >= 0 && a.right <= innerWidth && a.top >= b2.top - 1 && a.bottom <= b2.bottom + 1; }); check(inside, '18 phone: the warning fits the canvas');
  await pg.tap('[data-pop=fix]'); check(await n() === 'd4_sig', '18 phone: Fix it works');
  await pg.tap('#fit'); const cdp = await ph.context.newCDPSession(pg), z0 = await pg.evaluate(() => window.vesper.view().k), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[150, 300], [220, 300]]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[150 - i * 10, 300], [220 + i * 10, 300]]); await touch('touchEnd', []); check((await pg.evaluate(() => window.vesper.view().k)) > z0 * 1.8, '18 phone: pinch zooms');
  await pg.tap('#fit'); const g = await pg.evaluate(() => window.vesper.screenOf('irC', 'vcc')), y0 = await pg.evaluate(() => window.vesper.scene().components.find((x) => x.id === 'irC').yMm); await touch('touchStart', [[g.x, g.y + 17]]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[g.x, g.y + 17 + i * 4]]); await touch('touchEnd', []); check(await pg.evaluate(() => window.vesper.scene().components.find((x) => x.id === 'irC').yMm) > y0 + 5, '18 phone: a part drags by touch');
  check(ph.logs.length === 0, '19 phone: no console messages', ph.logs); await ph.close();

  // two devices sharing the account copy (a stand-in for claude.ai's storage)
  const cl = await open(); const fake = () => { let v = JSON.parse(localStorage.getItem('fake-db') || 'null'); const subs = []; const snap = () => ({ exists: !!v, data: () => v, metadata: { fromCache: false } }); window.fakeWrite = (d2) => { v = d2; localStorage.setItem('fake-db', JSON.stringify(v)); subs.forEach((f2) => f2(snap())); }; window.claude = { use: async (x) => x === 'db' ? { doc: () => ({ onSnapshot(f2) { subs.push(f2); setTimeout(() => f2(snap()), 20); }, set: async (d2) => window.fakeWrite(d2) }) } : null }; };
  await cl.context.addInitScript(fake); await cl.page.reload(); await cl.page.waitForTimeout(300); const db = () => cl.page.evaluate(() => JSON.parse(localStorage.getItem('fake-db') || 'null'));
  check(await db() === null, 'account copy: opening the page writes nothing'); await cl.page.check('[data-check=mL1]'); await cl.page.waitForTimeout(1300); const stored = await db(); check(stored && JSON.parse(stored.json).wires.find((x) => x.id === 'mL1').checked, 'account copy: an edit is stored');
  const other = JSON.parse(stored.json); other.wires.find((x) => x.id === 'mR1').checked = true; await cl.page.evaluate((x) => window.fakeWrite(x), { json: JSON.stringify(other), rev: 'other' }); check(await cl.page.isChecked('[data-check=mR1]'), 'account copy: an edit from another device appears');
  await cl.page.check('[data-check=mL2]'); other.wires.find((x) => x.id === 'mR2').checked = true; await cl.page.evaluate((x) => window.fakeWrite(x), { json: JSON.stringify(other), rev: 'other2' }); check(await cl.page.isVisible('#dlg'), 'account copy: clashing edits ask which to keep'); await cl.page.click('#dlg button[value=theirs]'); await cl.page.waitForTimeout(100); check(await cl.page.isChecked('[data-check=mR2]') && !(await cl.page.isChecked('[data-check=mL2]')), 'account copy: the chosen version is used'); await cl.close();
}

// ---------------------------------------------------------------- 3D view
async function view3d(open) {
  const quiet = (l) => l.filter((x) => !/GPU stall|GL Driver/.test(JSON.stringify(x)));   // software rendering in the test browser
  const { page, logs, close } = await open(); await page.waitForFunction(() => window.vesper);
  const S = () => page.evaluate(() => window.vesper.scene()), parts = async () => JSON.stringify([(await S()).components, (await S()).wires]), before = await parts();
  const go = async (n) => { await page.click(`[data-dim="${n}"]`); if (n === 3) await page.waitForFunction(() => window.vesper.v3()?.ready()); };
  const pick = async (id) => { await page.click('[data-tab=parts]'); await page.click(`[data-act=part][data-id=${id}]`); };
  const truePins = async () => { const s = await S(); let worst = 0; for (const c of s.components) for (const p of c.pins) { const a = await page.evaluate(([x, y]) => window.vesper.v3().pinAt(x, y), [c.id, p.id]), b = M.pinWorld(c, p); worst = Math.max(worst, Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - M.pinWorldZ(s, c, p))); } return worst; };
  await go(3); check(await page.isVisible('#view3d canvas') && !(await page.isVisible('#stage svg')) && await page.isDisabled('[data-tool=wire]'), '3D opens, wiring tools are off');
  check(await truePins() < 0.01, '3D: every pin is where the flat view has it', await truePins());
  const at = (x, y, z) => page.evaluate(([a, b, c]) => { const p = window.vesper.v3().project(a, b, c), r = document.getElementById('view3d').getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }, [x, y, z]);
  await page.click('[data-look=top]'); let s = await S(); const b = s.components.find((c) => c.id === 'battery') || s.components.find((c) => c.type === 'battery');
  await page.mouse.click(...await at(b.xMm + b.widthMm * 0.7, b.yMm + b.heightMm * 0.8, b.zMm + b.thickMm)); check(await page.inputValue('[data-f=name]') === b.name, '3D: clicking a part selects it');
  const mid = M.route3d(s, s.wires.find((w) => w.id === 'irR_out')).pts, m = mid[Math.floor(mid.length * 0.6)]; await page.mouse.click(...await at(m.x, m.y, m.z)); check(await page.isVisible('#len3') && /irR|Right IR/.test(await page.innerText('#panel')), '3D: clicking a wire selects it and shows its length with height', (await page.innerText('#panel')).slice(0, 80));
  await page.click('[data-look=angle]'); const cam = () => page.evaluate(() => window.vesper.v3().camera()), c0 = await cam(), box = await page.locator('#view3d').boundingBox();
  await page.mouse.move(box.x + 60, box.y + 200); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 240, { steps: 5 }); await page.mouse.up(); check(JSON.stringify(await cam()) !== JSON.stringify(c0), '3D: dragging turns the view');
  const labels = () => page.evaluate(() => { const r = [...document.querySelectorAll('#view3d .tags>div')].filter((d) => d.style.visibility !== 'hidden' && d.querySelector('.tag')).map((d) => d.firstChild.getBoundingClientRect()); return r.length > 3 && !r.some((a, i) => r.some((q, j) => j > i && a.left < q.right - 1 && q.left < a.right - 1 && a.top < q.bottom - 1 && q.top < a.bottom - 1)); });
  await page.waitForTimeout(100); check(await labels(), '3D: names do not cover each other');
  await page.click('.bang'); check(await page.isVisible('#pop'), '3D: a warning badge opens its warning'); await page.keyboard.press('Escape');
  check(await parts() === before, 'looking around in 3D changes nothing in the scene');
  // heights, turning and flipping
  await pick('hat'); const under = () => page.evaluate(() => window.vesper.v3().underside('hat')), u0 = await under(); await page.fill('[data-f=zMm]', '20'); await page.press('[data-f=zMm]', 'Tab');
  s = await S(); check(near(await under(), u0 + 3) && s.components.find((c) => c.id === 'hat').zProvenance === 'measured', '3D: typing a gap lifts the HAT and marks it measured', await under());
  await page.click('[data-act=step][data-d="1"]'); check((await S()).components.find((c) => c.id === 'pi').rotationDeg % 360 === 15 && await truePins() < 0.01, '3D: a 15 degree turn moves both boards and every pin'); if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, '10-3d.png') });
  await go(2); check(await page.isVisible('#stage svg') && !(await page.isVisible('#view3d')) && await page.isEnabled('[data-tool=wire]'), 'back to 2D with wiring tools on'); await go(3);
  await page.waitForTimeout(500); await page.reload(); await page.waitForFunction(() => window.vesper && window.vesper.v3()?.ready()); check((await S()).components.find((c) => c.id === 'hat').zMm === 20, 'the 3D choice and the height survive a reload');
  await pick('hat'); await page.uncheck('[data-f=stacked]'); s = await S(); const h = s.components.find((c) => c.id === 'hat'); check(!h.stackedOn && near(h.zMm, 50 + 1.4 + 20), 'unstacking keeps the HAT at its height', h.zMm); await page.click('#undo'); check(near((await S()).components.find((c) => c.id === 'hat').zMm, 20), 'undo restores the gap');
  check(quiet(logs).length === 0, '3D: no console messages', quiet(logs)); await close();

  const ph = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), pg = ph.page; await pg.waitForFunction(() => window.vesper); await pg.tap('[data-dim="3"]'); await pg.waitForFunction(() => window.vesper.v3()?.ready());
  const cam2 = () => pg.evaluate(() => window.vesper.v3().camera().join()), k0 = await cam2(), cdp = await ph.context.newCDPSession(pg), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[120, 300]]); for (let i = 1; i <= 5; i++) await touch('touchMove', [[120 + i * 15, 300]]); await touch('touchEnd', []); check(await cam2() !== k0, '3D phone: one finger turns the view');
  check(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '3D phone: no sideways overflow'); await pg.waitForTimeout(700); await pg.tap('[data-look=angle]'); await pg.waitForTimeout(100); check(await cam2() === k0, '3D phone: Angle goes back to the starting view'); if (process.env.SHOTS) { await pg.screenshot({ path: path.join(process.env.SHOTS, '11-3d-phone.png') }); } check(quiet(ph.logs).length === 0, '3D phone: no console messages', quiet(ph.logs)); await ph.close();

  const no = await open(); await no.context.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); }; }); await no.page.reload(); await no.page.waitForFunction(() => window.vesper); await no.page.click('[data-dim="3"]');
  await no.page.waitForFunction(() => /could not start 3D/.test(document.body.innerText)); check(await no.page.isVisible('#stage svg') && await no.page.isEnabled('[data-tool=wire]'), 'without 3D graphics it says so and stays in 2D'); await no.close();
}

(async () => {
  try { rules(); await ui(); } catch (e) { console.log('FAIL crashed: ' + e.stack); failures.push('crash'); }
  console.log(failures.length ? `\n${failures.length} failed` : '\nall passed'); process.exit(failures.length ? 1 : 0);
})();
