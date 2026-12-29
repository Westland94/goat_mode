// Geometry, wiring rules and scene import/migration. No DOM in here, so node can test it.
(function (root) {
  const Parts = typeof module !== 'undefined' ? require('./parts.js') : root.VParts;
  const SCHEMA = 3;
  const STATUSES = ['verified', 'unverified', 'suspect', 'planned'];
  const PROVS = ['manufacturer', 'datasheet', 'measured', 'photo_estimated', 'unknown'];
  const DIRS = ['input', 'output', 'bidirectional', 'power_in', 'power_out', 'ground', 'passive'];
  const KINDS = ['digital', 'pwm_servo', 'motor', 'i2c', 'usb', 'battery', 'power', 'ground', 'signal', 'other'];

  // ------------------------------------------------------------ geometry (mm)
  const rot = (x, y, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
  function toWorld(c, x, y) {
    if (c.flipped) x = c.widthMm - x;
    const [a, b] = rot(x - c.widthMm / 2, y - c.heightMm / 2, c.rotationDeg);
    return { x: c.xMm + c.widthMm / 2 + a, y: c.yMm + c.heightMm / 2 + b };
  }
  function toLocal(c, X, Y) {
    const [a, b] = rot(X - c.xMm - c.widthMm / 2, Y - c.yMm - c.heightMm / 2, -c.rotationDeg);
    const x = a + c.widthMm / 2;
    return { x: c.flipped ? c.widthMm - x : x, y: b + c.heightMm / 2 };
  }
  const pinWorld = (c, p) => toWorld(c, p.xMm, p.yMm);
  function exitDir(c, p) { const e = p.exit || [0, 1]; const [x, y] = rot(c.flipped ? -e[0] : e[0], e[1], c.rotationDeg); return { x, y }; }
  function corners(c) { return [[0, 0], [c.widthMm, 0], [c.widthMm, c.heightMm], [0, c.heightMm]].map(([x, y]) => toWorld(c, x, y)); }
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const byId = (scene, id) => scene.components.find((c) => c.id === id);
  function end(scene, w, e) {
    const comp = byId(scene, w[e + 'ComponentId']);
    const pin = comp && comp.pins.find((p) => p.id === w[e + 'PinId']);
    return pin ? { comp, pin } : null;
  }
  // Cubic segments through the bend points; the first and last leave along the connector's own direction.
  function route(scene, w) {
    const a = end(scene, w, 'from'), b = end(scene, w, 'to');
    if (!a || !b) return null;
    const pts = [pinWorld(a.comp, a.pin), ...(w.bendPointsMm || []).map((p) => ({ x: p.xMm, y: p.yMm })), pinWorld(b.comp, b.pin)];
    const n = pts.length, tan = pts.map((p, i) => {
      if (i === 0 || i === n - 1) return null;
      const d = { x: pts[i + 1].x - pts[i - 1].x, y: pts[i + 1].y - pts[i - 1].y }, l = Math.hypot(d.x, d.y) || 1;
      return { x: d.x / l, y: d.y / l };
    });
    tan[0] = exitDir(a.comp, a.pin);
    const eb = exitDir(b.comp, b.pin); tan[n - 1] = { x: -eb.x, y: -eb.y };
    const segs = [];
    for (let i = 0; i < n - 1; i++) {
      const l = dist(pts[i], pts[i + 1]), k = Math.min(l * 0.36, 40);
      segs.push([pts[i], { x: pts[i].x + tan[i].x * k, y: pts[i].y + tan[i].y * k }, { x: pts[i + 1].x - tan[i + 1].x * k, y: pts[i + 1].y - tan[i + 1].y * k }, pts[i + 1]]);
    }
    const at = ([p, q, r, s], t) => { const u = 1 - t; return { x: u * u * u * p.x + 3 * u * u * t * q.x + 3 * u * t * t * r.x + t * t * t * s.x, y: u * u * u * p.y + 3 * u * u * t * q.y + 3 * u * t * t * r.y + t * t * t * s.y }; };
    let length = 0; const mids = [];
    for (const s of segs) { let prev = s[0]; for (let i = 1; i <= 24; i++) { const q = at(s, i / 24); length += dist(prev, q); prev = q; } mids.push(at(s, 0.5)); }
    const f = (v) => v.toFixed(2);
    const d = `M${f(pts[0].x)} ${f(pts[0].y)}` + segs.map((s) => `C${f(s[1].x)} ${f(s[1].y)} ${f(s[2].x)} ${f(s[2].y)} ${f(s[3].x)} ${f(s[3].y)}`).join('');
    return { d, segs, length, straight: dist(pts[0], pts[n - 1]), pts, mids, a: pts[0], b: pts[n - 1], mid: mids[Math.floor(mids.length / 2)] };
  }

  // ------------------------------------------------------------ heights
  const known = (p) => /^(measured|manufacturer|datasheet)$/.test(p);
  const baseOf = (scene, c) => c.stackedOn && c.stackedOn !== c.id ? byId(scene, c.stackedOn) : null;
  // Underside of a part above the floor. A stacked board counts up from the top of the board below it.
  const floorZ = (scene, c) => { const b = baseOf(scene, c); return c.zMm + (b ? b.zMm + b.thickMm : 0); };
  const heightKnown = (scene, c) => { const b = baseOf(scene, c); return known(c.zProvenance) && (!b || (known(b.zProvenance) && known(b.thickProvenance))); };
  // Where a wire meets a connector, above the part's underside. Connector and plug heights are estimates, except the Pi's.
  function pinZ(c, p) {
    const t = c.thickMm, k = p.portClass, up = {
      usb_host: /_up$/.test(p.id) ? 12 : 4, usb_charge_in: 1.6, usb_device: 1.6, usb_power_in: 1.5, motor: 9.8, battery: 3, module: 2.5, i2c: /port/.test(p.portId) ? 1.5 : 16, ws2812: 5,
    }[k];
    const body = { motor_lead: 11, usb_plug: 24, battery_plug: 9.5, servo_plug: 4, usb_source: t / 2 }[k];
    const z = body !== undefined ? body : t + (up !== undefined ? up : p.id === 'eth' ? 7 : p.id === 'hdmi' ? 3 : /header/.test(p.connector || '') ? 16 : 1);
    return c.flipped ? t - z : z;
  }
  const pinWorldZ = (scene, c, p) => floorZ(scene, c) + pinZ(c, p);
  // The flat route, lifted: height eases from one connector to the other along its length. Level ends give the flat length.
  function route3d(scene, w) {
    const r = route(scene, w); if (!r) return null;
    const a = end(scene, w, 'from'), b = end(scene, w, 'to'), za = pinWorldZ(scene, a.comp, a.pin), zb = pinWorldZ(scene, b.comp, b.pin), pts = [{ ...r.a, s: 0 }];
    for (const [p, q, u, v] of r.segs) for (let i = 1; i <= 24; i++) {
      const t = i / 24, m = 1 - t, l = pts[pts.length - 1], f = (k) => m * m * m * p[k] + 3 * m * m * t * q[k] + 3 * m * t * t * u[k] + t * t * t * v[k], n = { x: f('x'), y: f('y') };
      n.s = l.s + dist(l, n); pts.push(n);
    }
    const L = pts[pts.length - 1].s || 1; let length = 0;
    pts.forEach((p, i) => { const t = p.s / L; p.z = za + (zb - za) * t * t * (3 - 2 * t); if (i) length += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z); });
    return { pts, length, straight: Math.hypot(r.straight, zb - za), known: heightKnown(scene, a.comp) && heightKnown(scene, b.comp) };
  }

  // ------------------------------------------------------------ rules
  const RULES = {
    'ir-out-pwm': 'IR receiver OUT on a servo/PWM port', 'ir-out-power': 'IR receiver OUT on a power or ground pin', 'ir-out-port': 'IR receiver OUT on a port that is not digital input',
    'ir-vcc': 'IR receiver VCC on SIG or GND', 'ir-vcc-5v': 'IR receiver powered from 5V', 'ir-gnd': 'IR receiver GND not on GND', 'ir-map': 'IR receiver on a different row than mapped',
    'motor-m3': 'Left motor on M3', 'motor-map': 'Motor on a different port than mapped', 'motor-pin': 'Motor lead on a non-motor pin', 'motor-split': 'Motor leads on two different ports',
    'servo-digital': 'Servo on a digital row', 'servo-shared': 'Servo on a channel the motors use', 'servo-column': 'Servo lead in the wrong column', 'servo-port': 'Servo on a port that is not PWM', 'servo-map': 'Servo on a different channel than mapped',
    'hx-gpio13': 'HX-53 DAT on GPIO13', 'hx-gpio': 'HX-53 DAT not on GPIO14', 'hx-power': 'HX-53 power reversed or misplaced', 'module-id': 'HW-201 used as the dock transmitter',
    'battery-port': 'Battery on the wrong port', 'battery-order': 'Battery leads crossed', 'battery-unconfirmed': 'Battery lead order not confirmed', 'hat-usbc': 'HAT USB-C used as an output', 'usb-port': 'USB plug on the wrong port',
    'two-outputs': 'Two outputs connected', 'power-ground': 'Power connected to ground', 'over-voltage': '5V into a 3.3V pin', 'supply-mismatch': 'Two different supplies connected', 'kind': 'Connection types do not match',
    'shared-pin': 'More than one wire on a pin', 'unconnected': 'Required pin not connected', 'too-short': 'Cable too short', 'tight-bend': 'Bend too tight', 'overlap': 'Connector covered by another part', 'same-part': 'Wire loops back to the same part',
    'unverified-size': 'Size not measured', 'front-edge': 'Front edge of the Pi not confirmed', '5vin-jumper': '5Vin jumper not confirmed',
  };
  const IR_ROW = { left: '4', center: '27', right: '22' };
  const MOTOR_PORT = { left: 'M1', right: 'M0' };
  const SERVO_PORT = { pan: 'P2', tilt: 'P1' };
  const isMotor = (c) => /^tt_motor/.test(c.type);
  const wireKey = (w) => `${w.fromComponentId}.${w.fromPinId}>${w.toComponentId}.${w.toPinId}`;
  const pinName = (e) => `${e.comp.name} ${e.pin.label}`;

  function validate(scene) {
    const issues = [];
    const ends = new Map(scene.wires.map((w) => [w.id, { from: end(scene, w, 'from'), to: end(scene, w, 'to') }]));
    const use = new Map();
    for (const w of scene.wires) for (const e of ['from', 'to']) { const k = w[e + 'ComponentId'] + '.' + w[e + 'PinId']; if (!use.has(k)) use.set(k, []); use.get(k).push(w); }
    const wiresOn = (cid, pid) => use.get(cid + '.' + pid) || [];
    const hat = scene.components.find((c) => c.type === 'fusion_hat');
    const portOf = (comp, pid, w0) => { for (const w of wiresOn(comp.id, pid)) { if (w === w0) continue; const x = ends.get(w.id); const o = x.from && x.from.comp === comp && x.from.pin.id === pid ? x.to : x.from; if (o) return o; } return null; };
    const freeRow = (comp, w) => {
      const want = IR_ROW[comp.position];
      const free = (g) => wiresOn(hat.id, `d${g}_sig`).every((x) => x === w);
      return [want, '17', '4', '27', '22'].filter(Boolean).find(free) || want || '17';
    };

    for (const w of scene.wires) {
      const { from, to } = ends.get(w.id);
      if (!from || !to) { issues.push({ ruleId: 'kind', severity: 'error', wireId: w.id, msg: 'This wire points at a pin that no longer exists.' }); continue; }
      let hit = false;
      const add = (ruleId, severity, msg, suggest, fix, atEnd) => { hit = true; issues.push({ ruleId, severity, msg, suggest, fix, wireId: w.id, atEnd: atEnd || 'to' }); };
      const both = (fn) => { fn(from, to, 'to'); fn(to, from, 'from'); };   // (this end, other end, name of the other end)
      const land = (e, comp, pid) => comp ? [{ wireId: w.id, end: e, compId: comp.id, pinId: pid }] : null;
      if (from.comp === to.comp) add('same-part', 'warning', `Both ends are on ${from.comp.name}. A jumper across one part is rarely intended.`);

      both((s, t, e) => {
        const T = t.pin, C = s.comp, cls = T.portClass;
        // --- IR receivers
        if (C.type === 'ir_receiver') {
          const row = hat && freeRow(C, w), mine = hat && `GPIO${row}`;
          const col = (c) => hat ? [`${hat.name} ${mine} ${c === 'sig' ? 'SIG (yellow)' : c === 'vcc' ? '3V3 (red)' : '- (black)'}`, land(e, hat, `d${row}_${c}`)] : [];
          if (s.pin.role === 'sig') {
            if (cls === 'pwm' || cls === 'pwm_motor') add('ir-out-pwm', 'error', `${T.portId} is a servo/PWM channel, and servo channels are outputs. The receiver's OUT is also an output, so nothing would read it. It needs a digital input row, on the yellow SIG pin.`, ...col('sig'), e);
            else if (T.role === 'vcc' || T.role === 'gnd') add('ir-out-power', 'error', `OUT is the receiver's signal, but ${T.label} is a ${T.role === 'gnd' ? 'ground' : 'power'} pin. That shorts the receiver's output.`, ...col('sig'), e);
            else if (cls === 'adc') add('ir-out-port', 'error', `${T.portId} is in the analog block. It looks the same as the digital block next to it, but the beacon signal needs a digital row.`, ...col('sig'), e);
            else if (t.comp.type === 'fusion_hat' && cls !== 'digital') add('ir-out-port', 'error', `${T.label} is not a digital input row.`, ...col('sig'), e);
            else if (cls === 'digital' && IR_ROW[C.position] && T.portId !== 'GPIO' + IR_ROW[C.position]) add('ir-map', 'warning', `The ${C.position} receiver is mapped to GPIO${IR_ROW[C.position]}, but this lands on ${T.portId}. The robot would read this side as another one.`, `${hat.name} GPIO${IR_ROW[C.position]} SIG (yellow)`, land(e, hat, `d${IR_ROW[C.position]}_sig`), e);
          } else if (s.pin.role === 'vcc') {
            if (T.role === 'gnd' || T.role !== 'vcc') add('ir-vcc', 'error', `VCC powers the receiver and must go to 3V3. ${T.label} is ${T.role === 'gnd' ? 'ground, so this shorts the supply' : 'a signal pin and cannot power it'}.`, ...col('vcc'), e);
            else if (T.voltage === '5V') add('ir-vcc-5v', 'warning', `${T.label} is 5V. On 5V the receiver's OUT can swing to 5V, which the Pi's 3.3V inputs do not tolerate.`, ...col('vcc'), e);
          } else if (s.pin.role === 'gnd' && T.role !== 'gnd') add('ir-gnd', 'error', `The receiver's GND must go to a black - pin. ${T.label} is ${T.role === 'vcc' ? 'power, so this shorts the supply' : 'a signal pin'}.`, ...col('gnd'), e);
        }
        // --- motors
        if (isMotor(C)) {
          const want = MOTOR_PORT[C.position], pid = want && `${want.toLowerCase()}_${s.pin.role}`;
          if (cls !== 'motor') { if (!isMotor(t.comp)) add('motor-pin', 'error', `A motor lead only belongs on a motor port. ${T.label} cannot drive a motor and may be damaged by it.`, want && hat ? `${hat.name} ${want}` : 'A motor port, M0 to M3', want ? land(e, hat, pid) : null, e); }
          else if (C.position === 'left' && T.portId === 'M3') add('motor-m3', 'error', 'The left motor is physically on M1 and the right on M0. M3 came from the old teleop code, which assumed the wrong port.', `${hat.name} M1`, land(e, hat, pid), e);
          else if (want && T.portId !== want) add('motor-map', 'warning', `The ${C.position} motor is mapped to ${want}, but this lands on ${T.portId}. Drive code would move the wrong wheel or nothing.`, `${t.comp.name} ${want}`, land(e, t.comp, pid), e);
          else if (s.pin.role === 'a') { const o = portOf(C, 'l2'); if (o && o.pin.portClass === 'motor' && o.pin.portId !== T.portId) add('motor-split', 'error', `This motor has one lead on ${T.portId} and the other on ${o.pin.portId}. Both leads need the same port.`, null, null, e); }
        }
        // --- servos
        if (C.type === 'servo') {
          const want = SERVO_PORT[C.position], port = (want || 'P0').toLowerCase(), fix = hat ? land(e, hat, `${port}_${s.pin.role}`) : null, sug = hat ? `${hat.name} ${port.toUpperCase()} ${s.pin.role === 'sig' ? 'SIG (yellow)' : s.pin.role === 'vcc' ? '5V (red)' : '- (black)'}` : null;
          if (cls === 'digital' || cls === 'adc') {
            const others = ['vcc', 'gnd'].map((r) => portOf(C, r)).every((o) => o && !/^(digital|adc)$/.test(o.pin.portClass));
            if (s.pin.role === 'sig' && cls === 'digital' && others) add('servo-digital', 'warning', `Signal only on ${T.portId}, with power and ground elsewhere. It can work with software PWM, but it will jitter, and Vesper's code drives servos on P0 to P3.`, sug, fix, e);
            else add('servo-digital', 'error', `${T.portId} is a ${cls === 'digital' ? 'digital' : 'analog'} row with 3.3V power. A servo needs 5V and a PWM signal, from a servo port.`, sug, fix, e);
          } else if (cls === 'pwm_motor') add('servo-shared', 'error', `${T.portId} is one of P4 to P11, which the HAT uses to drive the motors. A servo here would move whenever that motor runs.`, sug, fix, e);
          else if (cls === 'pwm') {
            if (T.role !== s.pin.role) add('servo-column', 'error', `The servo's ${s.pin.label} is on ${T.label}. The columns are SIG, 5V, - from left to right.`, `${t.comp.name} ${T.portId}`, land(e, t.comp, `${T.portId.toLowerCase()}_${s.pin.role}`), e);
            else if (want && T.portId !== want) add('servo-map', 'warning', `The ${C.position} servo was mapped to ${want}, but this lands on ${T.portId}. Pan and tilt would be swapped or dead.`, sug, fix, e);
          } else if (t.comp.type === 'fusion_hat') add('servo-port', 'error', `${T.label} is not a servo port.`, sug, fix, e);
        }
        // --- dock beacon
        if (C.type === 'hx53' && t.comp.type === 'esp32s3') {
          const E = t.comp;
          if (s.pin.role === 'sig') {
            if (T.id === 'io13') add('hx-gpio13', 'warning', 'With one 3-wire plug this cannot line up: the edge runs 13, 14, 5Vin, GND, and 14 sits between 13 and 5Vin. A plug on 5Vin and GND puts DAT on 14.', 'GPIO14, or three separate leads', land(e, E, 'io14'), e);
            else if (T.role !== 'sig') add('hx-power', 'error', `DAT is the beacon's signal, but ${T.label} is ${T.role === 'gnd' ? 'ground' : 'power'}.`, 'GPIO14', land(e, E, 'io14'), e);
            else if (T.id !== 'io14') add('hx-gpio', 'warning', `The dock firmware drives the beacon on GPIO14, but DAT lands on ${T.label}.`, 'GPIO14', land(e, E, 'io14'), e);
          } else {
            const pid = s.pin.role === 'vcc' ? '5vin_l21' : 'gnd_l22';
            if (T.role !== s.pin.role) {
              const other = scene.wires.find((x) => x !== w && wiresOn(C.id, s.pin.role === 'vcc' ? 'gnd' : 'vcc').includes(x));
              const ops = land(e, E, pid);
              if (other && T.role !== 'sig') { const oe = other.fromComponentId === C.id ? 'to' : 'from'; ops.push({ wireId: other.id, end: oe, compId: E.id, pinId: s.pin.role === 'vcc' ? 'gnd_l22' : '5vin_l21' }); }
              add('hx-power', 'error', `The beacon's ${s.pin.label} is on ${T.label}. ${T.role === 'sig' ? 'A GPIO pin cannot power it.' : 'VCC and GND are reversed, which can destroy the module.'}`, s.pin.role === 'vcc' ? 'VCC on 5Vin, GND on GND' : 'GND on GND, VCC on 5Vin', ops, e);
            } else if (T.voltage === '3.3V') add('hx-power', 'warning', 'The beacon is on 3V3. It is mapped to 5Vin, and on 3.3V its range drops.', '5Vin', land(e, E, pid), e);
          }
        }
        // --- HW-201 driven as if it were the beacon
        if (C.type === 'hw201' && s.pin.role === 'sig' && t.comp.type === 'esp32s3') add('module-id', 'error', HW_MSG, 'Swap in the HX-53', null, e);
        // --- battery and USB
        if (C.type === 'battery') {
          if (cls !== 'battery') { if (t.comp.type !== 'battery') add('battery-port', 'error', `A battery lead (6 to 8.4 V) is on ${T.label}. It belongs only on the HAT's 3-pin BAT port.`, hat && `${hat.name} BAT`, land(e, hat, { gnd: 'bat_1', mid: 'bat_2', vcc: 'bat_3' }[s.pin.role]), e); }
          else if (T.role !== s.pin.role) add('battery-order', 'error', `${s.pin.label} is on ${T.label}. Crossed battery leads can damage the cells and the HAT.`, 'GND, middle, VCC in order', land(e, t.comp, { gnd: 'bat_1', mid: 'bat_2', vcc: 'bat_3' }[s.pin.role]), e);
        }
        if (s.pin.portClass === 'usb_charge_in' && t.comp.type !== 'usb_charger') add('hat-usbc', 'error', `The HAT's USB-C port only takes power in, to charge the battery. It cannot power ${t.comp.type === 'esp32s3' ? 'the ESP32' : t.comp.name} or act as a USB host.`, t.comp.type === 'esp32s3' ? 'Power the ESP32 from its own USB supply' : t.comp.type === 'c920' ? 'A USB-A port on the Pi' : null, t.comp.type === 'c920' && byId(scene, 'pi') ? [{ wireId: w.id, end: e === 'to' ? 'from' : 'to', compId: 'pi', pinId: 'usb_a_up' }] : null, e);
        else if (C.type === 'c920' && cls !== 'usb_host' && cls !== 'usb_charge_in') add('usb-port', 'error', `The camera needs a USB host port. ${T.label} is not one.`, 'A USB-A port on the Pi', null, e);
      });

      // --- general electrical checks, only when nothing more specific already fired
      if (!hit) {
        const A = from.pin, B = to.pin, dirs = [A.direction, B.direction], pw = (p) => p.direction === 'power_out' || p.direction === 'power_in';
        if ((pw(A) && B.direction === 'ground') || (pw(B) && A.direction === 'ground')) add('power-ground', 'error', `${pinName(from)} is power and ${pinName(to)} is ground. That is a short circuit.`);
        else if (dirs[0] === 'output' && dirs[1] === 'output') add('two-outputs', 'error', `${pinName(from)} and ${pinName(to)} are both outputs, so they would fight each other.`);
        else if (dirs[0] === 'power_out' && dirs[1] === 'power_out') add(A.voltage === B.voltage ? 'two-outputs' : 'supply-mismatch', 'error', `Both ends supply power (${A.voltage} and ${B.voltage}). One supply would back-feed the other.`);
        else {
          const volt = (x, y) => x.voltage === '5V' && (x.direction === 'output' || x.direction === 'power_out') && y.voltage === '3.3V';
          const bad = (x, y) => (x.allowedKinds && x.allowedKinds.length && !x.allowedKinds.includes(y.kind)) || (x.forbiddenKinds || []).includes(y.kind);
          if (volt(A, B) || volt(B, A)) add('over-voltage', 'error', `This puts 5V on a 3.3V pin (${pinName(volt(A, B) ? to : from)}).`);
          else if (bad(A, B) || bad(B, A)) add('kind', 'error', `${pinName(from)} is ${A.kind.replace('_', '/')} and ${pinName(to)} is ${B.kind.replace('_', '/')}. These should not be connected.`);
          else if ((A.voltage === 'unknown' || B.voltage === 'unknown')) issues.push({ ruleId: 'kind', severity: 'info', wireId: w.id, quiet: true, msg: 'Voltage is not known on one end, so this wire cannot be checked.' });
        }
      }
      const r = route(scene, w);
      const r3 = route3d(scene, w), len = r3.known ? r3 : r, how = r3.known ? ', height included' : '';   // guessed heights must not raise warnings
      if (w.lengthMm > 0 && len.straight > w.lengthMm) add('too-short', 'warning', `The pins are ${Math.round(len.straight)} mm apart${how}, but the cable is ${w.lengthMm} mm.`, 'A longer cable, or move the parts closer');
      else if (w.lengthMm > 0 && len.length > w.lengthMm) add('too-short', 'warning', `The drawn route is ${Math.round(len.length)} mm${how}, but the cable is ${w.lengthMm} mm.`, 'A straighter route or a longer cable');
      for (let i = 1; i < r.pts.length - 1; i++) {
        const u = { x: r.pts[i - 1].x - r.pts[i].x, y: r.pts[i - 1].y - r.pts[i].y }, v = { x: r.pts[i + 1].x - r.pts[i].x, y: r.pts[i + 1].y - r.pts[i].y };
        const cos = (u.x * v.x + u.y * v.y) / ((Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) || 1);
        if (cos > 0.87) { issues.push({ ruleId: 'tight-bend', severity: 'warning', wireId: w.id, quiet: true, msg: 'The route doubles back on itself at a bend point. A real cable would kink there.' }); break; }
      }
      const five = [from, to].find((x) => /^5vin/.test(x.pin.id));
      if (five && !hit) issues.push({ ruleId: '5vin-jumper', severity: 'info', wireId: w.id, quiet: true, msg: 'On YD-style ESP32-S3 clones, 5Vin only carries USB 5V when the IN-OUT solder pad is bridged. If the beacon is dim or dead, measure 5Vin to GND first.' });
    }

    for (const [k, list] of use) if (list.length > 1) {
      const w = list[list.length - 1], e = `${w.fromComponentId}.${w.fromPinId}` === k ? 'from' : 'to', x = ends.get(w.id)[e];
      if (!x || x.pin.rail) continue;
      issues.push({ ruleId: 'shared-pin', severity: 'warning', wireId: w.id, atEnd: e, msg: `${list.length} wires share ${pinName(x)}. One header pin takes one plug.`, suggest: 'Give each wire its own pin, or mark the pin as a power/ground rail' });
    }

    for (const c of scene.components) {
      const add = (ruleId, severity, msg, o) => issues.push({ ruleId, severity, msg, compId: c.id, quiet: true, ...o });
      const claims = /hx-?53|transmit|beacon/i.test(c.name);
      if (c.type === 'hw201' && claims) add('module-id', 'error', HW_MSG, { quiet: false, suggest: 'Swap in the HX-53' });
      if (c.type === 'hx53' && c.looksLike && Object.values(c.looksLike).some(Boolean)) add('module-id', 'error', HW_MSG, { quiet: false, suggest: 'Change this part\'s type to HW-201 and find the real HX-53' });
      const missing = c.pins.filter((p) => p.required && !wiresOn(c.id, p.id).length);
      if (missing.length) add('unconnected', 'warning', `${c.name}: ${missing.map((p) => p.label).join(', ')} not connected.`);
      if (c.type === 'battery') {
        const ws = scene.wires.filter((w) => w.fromComponentId === c.id || w.toComponentId === c.id);
        if (ws.length && ws.some((w) => w.status !== 'verified')) add('battery-unconfirmed', 'warning', 'Battery lead order (GND, middle, VCC) is not confirmed at the plug or the HAT socket. Check with a multimeter, then mark all three battery wires verified.');
      }
      if (c.dimensionProvenance === 'unknown') add('unverified-size', 'info', `${c.name}: size not measured. The outline is a placeholder.`);
      if (c.type === 'pi3b' && (!c.frontEdge || c.frontEdge === 'unknown')) add('front-edge', 'info', 'Which edge of the Pi faces the front of the robot is not confirmed. Set it in the Pi\'s details.');
    }
    // A part lying on another part's connectors
    const gapText = (a, b) => {
      if (![a, b].every((c) => heightKnown(scene, c) && known(c.thickProvenance))) return 'You could not plug in there.';
      const gap = Math.max(floorZ(scene, a) - floorZ(scene, b) - b.thickMm, floorZ(scene, b) - floorZ(scene, a) - a.thickMm);
      return gap > 0 ? `There is ${Math.round(gap)} mm between them, before connectors and plugs.` : 'They are at the same height, so you could not plug in there.';
    };
    const stacked = (a, b) => a.stackedOn === b.id || b.stackedOn === a.id;
    for (const a of scene.components) for (const b of scene.components) {
      if (a === b || stacked(a, b)) continue;
      const covered = b.pins.filter((p) => { const q = pinWorld(b, p), l = toLocal(a, q.x, q.y); return l.x > 0 && l.y > 0 && l.x < a.widthMm && l.y < a.heightMm; });
      if (covered.length) issues.push({ ruleId: 'overlap', severity: 'warning', compId: a.id, other: b.id, quiet: true, msg: `${a.name} covers ${covered.length} connector pin${covered.length > 1 ? 's' : ''} on ${b.name} (${covered.slice(0, 3).map((p) => p.label).join(', ')}${covered.length > 3 ? '…' : ''}). ${gapText(a, b)}` });
    }

    for (const i of issues) {
      const w = i.wireId && scene.wires.find((x) => x.id === i.wireId), c = i.compId && byId(scene, i.compId);
      i.title = RULES[i.ruleId];
      i.on = w ? wireKey(w) : i.ruleId === 'overlap' ? i.other : c.type;
      i.key = `${i.ruleId}|${i.wireId || i.compId}|${i.on}`;
      const o = ((w || c).overrides || []).find((x) => x.ruleId === i.ruleId && x.on === i.on);
      if (o) i.override = o;
      if (i.fix && i.fix.some((f) => !f)) i.fix = null;
    }
    const rank = { error: 0, warning: 1, info: 2 };
    return issues.sort((a, b) => (!!a.override - !!b.override) || rank[a.severity] - rank[b.severity]);
  }
  const HW_MSG = 'This is an HW-201 obstacle sensor, not the HX-53 beacon. Tell them apart by the blue potentiometer, the black receiver next to the clear LED, and the OUT/GND/VCC silkscreen. Its OUT pin reports obstacles; it has no DAT input to send the 38 kHz beacon.';

  // ------------------------------------------------------------ import
  // Returns a clean scene or throws an Error whose message lists what is wrong.
  function parseScene(input) {
    let s = input;
    if (typeof s === 'string') { try { s = JSON.parse(s); } catch (e) { throw new Error('This file is not valid JSON: ' + e.message); } }
    if (!s || typeof s !== 'object' || !Array.isArray(s.components) || !Array.isArray(s.wires)) throw new Error('This is not a Vesper wiring file: it has no "components" and "wires" lists.');
    if (s.schema > SCHEMA) throw new Error(`This file uses scene version ${s.schema}. This app reads up to version ${SCHEMA}.`);
    s = JSON.parse(JSON.stringify(s));
    const bad = [], num = (v) => typeof v === 'number' && isFinite(v), str = (v) => typeof v === 'string';
    const oneOf = (list, v, d) => list.includes(v) ? v : d;
    const ids = new Set(), pinIds = new Set();
    s.components.forEach((c, i) => {
      const at = `Part ${i + 1}${c && str(c.name) ? ` (${c.name})` : ''}`;
      if (!c || typeof c !== 'object') return bad.push(at + ' is not an object.');
      if (!str(c.id) || !c.id) bad.push(at + ' has no id.'); else if (ids.has(c.id)) bad.push(`${at} repeats the id "${c.id}".`);
      ids.add(c.id);
      for (const k of ['xMm', 'yMm', 'widthMm', 'heightMm']) if (!num(c[k])) bad.push(`${at}: ${k} must be a number.`);
      if (c.widthMm <= 0 || c.heightMm <= 0) bad.push(at + ' has a size of zero or less.');
      if (!Array.isArray(c.pins)) return bad.push(at + ' has no pins list.');
      c.name = str(c.name) ? c.name : 'Unnamed part'; c.type = str(c.type) ? c.type : 'generic'; c.notes = str(c.notes) ? c.notes : '';
      const h = Parts.heightsFor(c.type, c.position, !!c.stackedOn);   // versions 1 and 2 had no heights
      if (!num(c.zMm)) { c.zMm = h.zMm; c.zProvenance = h.zProvenance; }
      if (!(num(c.thickMm) && c.thickMm > 0)) { c.thickMm = h.thickMm; c.thickProvenance = h.thickProvenance; }
      c.zProvenance = oneOf(PROVS, c.zProvenance, 'unknown'); c.thickProvenance = oneOf(PROVS, c.thickProvenance, 'unknown');
      c.rotationDeg = num(c.rotationDeg) ? c.rotationDeg : 0;
      c.group = oneOf(['board', 'robot', 'dock', 'power', 'other'], c.group, 'other');
      c.status = oneOf(STATUSES, c.status, 'unverified'); c.dimensionProvenance = oneOf(PROVS, c.dimensionProvenance, 'unknown');
      c.overrides = Array.isArray(c.overrides) ? c.overrides.filter((o) => o && str(o.ruleId) && str(o.reason)) : [];
      c.pins.forEach((p, j) => {
        if (!p || !str(p.id) || !num(p.xMm) || !num(p.yMm)) return bad.push(`${at}: pin ${j + 1} needs an id, xMm and yMm.`);
        if (pinIds.has(c.id + '.' + p.id)) bad.push(`${at} repeats pin "${p.id}".`);
        pinIds.add(c.id + '.' + p.id);
        p.label = str(p.label) ? p.label : p.id; p.kind = oneOf(KINDS, p.kind, 'other'); p.direction = oneOf(DIRS, p.direction, 'passive'); p.voltage = str(p.voltage) ? p.voltage : 'unknown';
        if (!Array.isArray(p.exit) || !num(p.exit[0]) || !num(p.exit[1])) p.exit = [0, 1];
        for (const k of ['allowedKinds', 'forbiddenKinds']) if (p[k] && !Array.isArray(p[k])) delete p[k];
        if (!p.role) p.role = p.direction === 'ground' ? 'gnd' : /^power/.test(p.direction) ? 'vcc' : 'sig';
        p.portId = str(p.portId) ? p.portId : p.id; p.portClass = str(p.portClass) ? p.portClass : 'other';
      });
    });
    const wids = new Set();
    s.wires.forEach((w, i) => {
      const at = `Wire ${i + 1}${w && str(w.label) ? ` (${w.label})` : ''}`;
      if (!w || !str(w.id)) return bad.push(at + ' has no id.');
      if (wids.has(w.id)) bad.push(`${at} repeats the id "${w.id}".`); wids.add(w.id);
      for (const e of ['from', 'to']) if (!pinIds.has(w[e + 'ComponentId'] + '.' + w[e + 'PinId'])) bad.push(`${at}: its "${e}" end points at a pin that is not in the file.`);
      w.label = str(w.label) ? w.label : 'Wire'; w.notes = str(w.notes) ? w.notes : ''; w.status = oneOf(STATUSES, w.status, 'unverified'); w.checked = w.checked === true;
      w.color = /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : '#5b6168';
      w.bendPointsMm = Array.isArray(w.bendPointsMm) ? w.bendPointsMm.filter((p) => p && num(p.xMm) && num(p.yMm)) : [];
      if (!(num(w.lengthMm) && w.lengthMm > 0)) delete w.lengthMm;
      // Files written straight from the spec's type carry one `override`; the app keeps a list.
      w.overrides = Array.isArray(w.overrides) ? w.overrides.filter((o) => o && str(o.ruleId) && str(o.reason)) : [];
      if (w.override && str(w.override.reason) && str(w.override.ruleId)) w.overrides.push({ ...w.override, on: wireKey(w) });
      delete w.override;
    });
    // Version 1 scenes shipped with the Pi/HAT stack locked, which stopped it being dragged. Unlock it once.
    if (!(s.schema >= 2)) s.components.forEach((c) => { const base = s.components.find((b) => b && c && b.id === c.stackedOn); if (base) c.locked = base.locked = false; });
    if (bad.length) throw new Error(bad.slice(0, 6).join('\n') + (bad.length > 6 ? `\n…and ${bad.length - 6} more problems.` : ''));
    return { app: 'vesper-wiring', schema: SCHEMA, units: 'mm', components: s.components, wires: s.wires, layers: s.layers, view: s.view, savedAt: num(s.savedAt) ? s.savedAt : 0 };
  }

  const api = { SCHEMA, STATUSES, PROVS, DIRS, KINDS, RULES, rot, toWorld, toLocal, pinWorld, exitDir, corners, dist, byId, end, route, route3d, floorZ, pinZ, pinWorldZ, heightKnown, known, baseOf, validate, parseScene, wireKey, pinName, IR_ROW, MOTOR_PORT, SERVO_PORT };
  if (typeof module !== 'undefined') module.exports = api; else root.VModel = api;
})(typeof window === 'undefined' ? globalThis : window);
