// Part library for the Vesper wiring workbench. 1 unit = 1 mm, origin = top-left of the unrotated part, top view.
// Every size and pin order here says where it came from (dimensionProvenance + sources). Nothing is guessed silently:
// what no source confirms is `unverified`, and `measure` says what to check on the real part.
(function (root) {
  const P = 2.54;
  const r2 = (n) => Math.round(n * 100) / 100;

  // role: sig | vcc | gnd | a | b | mid | usb   dir: way the lead leaves the connector (part axes, for routing)
  function pin(id, label, role, x, y, o) {
    const base = {
      sig: { kind: 'digital', direction: 'bidirectional', voltage: '3.3V' },
      vcc: { kind: 'power', direction: 'power_out', voltage: '3.3V' },
      gnd: { kind: 'ground', direction: 'ground', voltage: '0V' },
      a: { kind: 'motor', direction: 'passive', voltage: 'motor' },
      b: { kind: 'motor', direction: 'passive', voltage: 'motor' },
      mid: { kind: 'battery', direction: 'passive', voltage: 'battery' },
      usb: { kind: 'usb', direction: 'bidirectional', voltage: '5V' },
    }[role];
    return Object.assign({ id, label, role }, base, { xMm: r2(x), yMm: r2(y), connector: 'pin header (Dupont)', exit: [0, 1], portId: id, portClass: 'gpio' }, o);
  }

  const rect = (x, y, w, h, fill, extra = '') => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" fill="${fill}" ${extra}/>`;
  const circ = (x, y, r, fill, extra = '') => `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r}" fill="${fill}" ${extra}/>`;
  const txt = (x, y, s, size = 1.6, fill = '#fff', extra = '') => `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" fill="${fill}" text-anchor="middle" ${extra}>${s}</text>`;
  const hole = (x, y, r = 1.375, pad = '#d9b64a') => circ(x, y, r + 1.3, pad) + circ(x, y, r, '#f3f4f0', 'stroke="#555" stroke-width=".15"');
  const chip = (x, y, w, h, label, size = 1.5) => rect(x, y, w, h, '#26292c', 'rx=".4"') + circ(x + 0.9, y + 0.9, 0.3, '#777') + (label ? txt(x + w / 2, y + h / 2 + size / 3, label, size, '#aab') : '');

  // ---------------------------------------------------------------- Raspberry Pi 3 Model B
  const GPIO = ['3V3', '5V', 'GPIO2 SDA', '5V', 'GPIO3 SCL', 'GND', 'GPIO4', 'GPIO14 TXD', 'GND', 'GPIO15 RXD', 'GPIO17', 'GPIO18', 'GPIO27', 'GND', 'GPIO22', 'GPIO23',
    '3V3', 'GPIO24', 'GPIO10 MOSI', 'GND', 'GPIO9 MISO', 'GPIO25', 'GPIO11 SCLK', 'GPIO8 CE0', 'GND', 'GPIO7 CE1', 'GPIO0 ID_SD', 'GPIO1 ID_SC', 'GPIO5', 'GND', 'GPIO6', 'GPIO12',
    'GPIO13', 'GND', 'GPIO19', 'GPIO16', 'GPIO26', 'GPIO20', 'GND', 'GPIO21'];
  const piPins = GPIO.map((g, i) => {
    const x = 32.5 + (Math.floor(i / 2) - 9.5) * P, y = 3.5 + (i % 2 ? -P / 2 : P / 2);
    const role = g === 'GND' ? 'gnd' : /V/.test(g) && !/GPIO/.test(g) ? 'vcc' : 'sig';
    return pin('h' + (i + 1), `${i + 1} ${g}`, role, x, y, { voltage: role === 'gnd' ? '0V' : g === '5V' ? '5V' : '3.3V', exit: [0, -1], connector: '2x20 male header', portId: 'header', portClass: 'gpio' });
  });
  [['usb_a_up', 'USB-A top deck, header side', 9, -2.6], ['usb_a_lo', 'USB-A lower deck, header side', 9, 2.6], ['usb_b_up', 'USB-A top deck, middle', 27, -2.6], ['usb_b_lo', 'USB-A lower deck, middle', 27, 2.6]]
    .forEach(([id, l, y, d]) => piPins.push(pin(id, l, 'usb', 87.2, y + d, { connector: 'USB-A female', exit: [1, 0], portClass: 'usb_host', edge: true, notes: 'USB 2.0 host port' })));
  piPins.push(pin('eth', 'Ethernet', 'usb', 87, 45.75, { kind: 'other', voltage: 'unknown', connector: 'RJ45 female', exit: [1, 0], portClass: 'other', edge: true }));
  piPins.push(pin('pwr', 'micro-USB power in', 'usb', 10.6, 56.6, { direction: 'power_in', connector: 'micro-USB female', portClass: 'usb_power_in', edge: true, notes: 'Leave empty while the HAT powers the Pi through the header.' }));
  piPins.push(pin('hdmi', 'HDMI', 'usb', 32, 57, { kind: 'other', voltage: 'unknown', connector: 'HDMI female', portClass: 'other', edge: true }));
  function drawPi() {
    const usb = (y) => rect(69.3, y - 6.55, 18, 13.1, '#c9ccd0', 'stroke="#777" stroke-width=".25" rx=".5"') + rect(70.6, y - 5.4, 15, 4.7, '#e7e9ec') + rect(70.6, y + 0.7, 15, 4.7, '#e7e9ec') + txt(78, y + 0.6, 'USB', 2.2, '#444');
    return rect(0, 0, 85, 56, '#1d7a46', 'rx="3" stroke="#0e4a29" stroke-width=".3"')
      + [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]].map(([x, y]) => hole(x, y)).join('')
      + rect(7.1, 0.95, 50.8, 5.1, '#1b1d1f', 'rx=".3"')
      + usb(9) + usb(27)
      + rect(65.6, 37.95, 21.4, 15.6, '#c9ccd0', 'stroke="#777" stroke-width=".25" rx=".5"') + txt(76, 46.5, 'ETHERNET', 2, '#444')
      + rect(19.9, 17.3, 14.1, 14.1, '#2b2e31', 'rx=".5"') + txt(27, 24, 'BCM2837', 1.8, '#c3c8cc') + txt(27, 26.6, 'SoC', 1.5, '#c3c8cc')
      + chip(55.4, 17.8, 9.1, 9.1, 'LAN9514', 1.4)
      + rect(6.9, 51.5, 7.6, 5.7, '#c9ccd0', 'stroke="#777" stroke-width=".2"') + txt(10.7, 50.6, 'PWR IN', 1.5)
      + rect(24.8, 45.4, 14.6, 12, '#c9ccd0', 'stroke="#777" stroke-width=".2"') + txt(32, 52, 'HDMI', 2, '#444')
      + rect(50.1, 43.5, 7, 12.5, '#222') + circ(53.6, 57, 2.6, '#222') + txt(53.6, 50, 'A/V', 1.7)
      + rect(43.6, 33.5, 2.8, 22, '#efe9d8', 'stroke="#888" stroke-width=".15"') + `<text transform="translate(48.6 44) rotate(-90)" font-size="1.5" fill="#fff" text-anchor="middle">CAMERA</text>`
      + rect(2.6, 17, 2.8, 22, '#efe9d8', 'stroke="#888" stroke-width=".15"') + `<text transform="translate(7.4 28) rotate(-90)" font-size="1.5" fill="#fff" text-anchor="middle">DISPLAY</text>`
      + txt(46, 12, 'Raspberry Pi 3 Model B', 2.2) + txt(12, 9, 'GPIO', 1.5);
  }

  // ---------------------------------------------------------------- SunFounder Fusion HAT+
  // Read off SunFounder's own pinout drawing (px), scaled so the drawing's mounting holes sit 58 mm apart (11.6 px/mm).
  // Cross-check: the same scale puts the holes 49 mm apart vertically and the header at a 2.54 mm pitch, matching the Pi drawing.
  const hx = (px) => (px - 445) / 11.6, hy = (py) => (py - 184) / 11.6;
  const hatPins = [];
  [['22', 833], ['27', 862], ['4', 892], ['17', 922]].forEach(([g, x]) => {
    const o = { portId: 'GPIO' + g, portClass: 'digital', connector: '3-pin male header (takes Dupont female)' };
    hatPins.push(pin(`d${g}_sig`, `GPIO${g} SIG`, 'sig', hx(x), hy(757), { ...o, allowedKinds: ['digital', 'signal'], forbiddenKinds: ['power', 'ground', 'motor', 'battery', 'usb', 'pwm_servo'], notes: '3.3V logic only. Goes straight to the Pi.' }));
    hatPins.push(pin(`d${g}_vcc`, `GPIO${g} 3V3`, 'vcc', hx(x), hy(786), { ...o, allowedKinds: ['power'], forbiddenKinds: ['signal', 'ground', 'motor'] }));
    hatPins.push(pin(`d${g}_gnd`, `GPIO${g} GND (-)`, 'gnd', hx(x), hy(816), { ...o, allowedKinds: ['ground'] }));
  });
  [980, 1010, 1039, 1069].forEach((x, i) => {
    const o = { portId: 'A' + i, portClass: 'adc', connector: '3-pin male header (takes Dupont female)' };
    hatPins.push(pin(`a${i}_sig`, `A${i} SIG`, 'sig', hx(x), hy(757), { ...o, kind: 'signal', direction: 'input', notes: 'Analog input. Looks the same as the digital block beside it.' }));
    hatPins.push(pin(`a${i}_vcc`, `A${i} 3V3`, 'vcc', hx(x), hy(786), o));
    hatPins.push(pin(`a${i}_gnd`, `A${i} GND (-)`, 'gnd', hx(x), hy(816), o));
  });
  [701, 671, 642, 612, 553, 524, 495, 465, 406, 377, 347, 318].forEach((y, i) => {
    const shared = i > 3, m = 3 - Math.floor((i - 4) / 2);
    const o = { portId: 'P' + i, portClass: shared ? 'pwm_motor' : 'pwm', exit: [1, 0], connector: '3-pin male header (takes servo plug)' };
    hatPins.push(pin(`p${i}_sig`, `P${i} SIG`, 'sig', hx(1120), hy(y), { ...o, kind: 'pwm_servo', direction: 'output', allowedKinds: ['pwm_servo'], forbiddenKinds: ['signal', 'digital', 'power', 'ground', 'motor'], notes: shared ? `Shared with motor port M${m}.` : 'Servo signal, output only.' }));
    hatPins.push(pin(`p${i}_vcc`, `P${i} 5V`, 'vcc', hx(1150), hy(y), { ...o, voltage: '5V', allowedKinds: ['power'] }));
    hatPins.push(pin(`p${i}_gnd`, `P${i} GND (-)`, 'gnd', hx(1180), hy(y), { ...o, allowedKinds: ['ground'] }));
  });
  [['M0', 1240, 213, -1], ['M1', 1397, 213, -1], ['M2', 1397, 805, 1], ['M3', 1240, 805, 1]].forEach(([m, x, y, d]) => {
    const o = { portId: m, portClass: 'motor', connector: 'XH2.54 2-pin male', exit: [0, d], allowedKinds: ['motor'], forbiddenKinds: ['digital', 'signal', 'power', 'ground', 'pwm_servo', 'i2c', 'usb', 'battery'], notes: 'Driver output, 1.8 A max. Which pin is + is not printed in the docs; swap the leads if the wheel runs backwards.' };
    hatPins.push(pin(m.toLowerCase() + '_a', m + ' pin 1', 'a', hx(x), hy(y), { ...o, direction: 'output' }));
    hatPins.push(pin(m.toLowerCase() + '_b', m + ' pin 2', 'b', hx(x + 29.5), hy(y), { ...o, direction: 'output' }));
  });
  [['bat_1', 'BAT pin 1 (GND?)', 'gnd', 501], ['bat_2', 'BAT middle', 'mid', 530], ['bat_3', 'BAT pin 3 (VCC?)', 'vcc', 559]].forEach(([id, l, role, y]) =>
    hatPins.push(pin(id, l, role, hx(540), hy(y), { kind: 'battery', direction: role === 'gnd' ? 'ground' : role === 'vcc' ? 'power_in' : 'passive', voltage: 'battery', connector: 'XH2.54 3-pin male', exit: [-1, 0], portId: 'BAT', portClass: 'battery', allowedKinds: ['battery'], forbiddenKinds: ['usb', 'motor', 'signal', 'digital'], unverified: true, notes: '6.0-8.4 V in. SunFounder documents GND / middle / VCC on the plug, but not which end of the board socket is which.' })));
  hatPins.push(pin('usbc', 'USB-C charging input', 'usb', hx(576), hy(842), { direction: 'power_in', connector: 'USB-C female', portId: 'USB-C', portClass: 'usb_charge_in', allowedKinds: ['usb'], notes: '5V/3A charging INPUT only. Not a USB host and not a power output.' }));
  hatPins.push(pin('qwiic', 'I2C port (QWIIC)', 'sig', hx(470), hy(298), { kind: 'i2c', connector: 'SH1.0 4-pin', exit: [-1, 0], portId: 'I2C port', portClass: 'i2c', unverified: true, notes: 'One keyed 4-wire plug, shown as one point.' }));
  const row = (y, x0, names, port, cls) => names.forEach((n, i) => {
    const role = n === '-' ? 'gnd' : n === '3V3' ? 'vcc' : 'sig';
    hatPins.push(pin(`${port.toLowerCase()}_${i}`, `${port} ${n}`, role, hx(x0 + i * 29.46), hy(y), { portId: port, portClass: cls, exit: [0, 1], ...(role === 'sig' ? { kind: cls === 'i2c' ? 'i2c' : 'digital' } : {}) }));
  });
  row(303, 710, ['-', '3V3', 'SDA', 'SCL'], 'I2C', 'i2c');
  row(333, 710, ['-', '3V3', 'TX', 'RX'], 'UART', 'uart');
  row(303, 881, ['-', '3V3', 'MO', 'MI', 'SCK', 'CS', 'BSY'], 'SPI', 'spi');
  [['-', 'gnd', 903], ['RGB', 'sig', 921], ['5V', 'vcc', 938]].forEach(([n, role, x]) => hatPins.push(pin('ws_' + n.replace('-', 'gnd').toLowerCase(), 'WS2812 ' + n, role, hx(x), hy(349), { portId: 'WS2812', portClass: 'ws2812', connector: 'ZH1.5 3-pin', ...(role === 'vcc' ? { voltage: '5V' } : role === 'sig' ? { direction: 'output' } : {}) })));

  const xh = (cx, cy, up) => rect(cx - 3.75, cy - 3.05, 7.5, 5.9, '#fbfbf8', 'stroke="#555" stroke-width=".25"') + rect(cx - 2.8, up ? cy - 2.9 : cy - 1.7, 5.6, 4.4, '#e3e3dd');
  function drawHat() {
    const b = '#30363b', silk = '#3a4045';
    let s = `<path d="M3 0H6.6L7.4 -.95H57.6L58.4 0H85.5A3 3 0 0 1 88.5 3V53A3 3 0 0 1 85.5 56H79.2V51.6A.8 .8 0 0 0 77.6 51.6V56H75.2V51.6A.8 .8 0 0 0 73.6 51.6V56H3A3 3 0 0 1 0 53V3A3 3 0 0 1 3 0Z" fill="#f7faf9" stroke="${b}" stroke-width=".3"/>`;
    s += [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]].map(([x, y]) => hole(x, y, 1.375, '#dfe3e2')).join('');
    s += rect(hx(526), hy(196), 51, 5.2, '#232527', 'rx=".3"');
    for (let i = 0; i < 20; i++) s += circ(hx(541) + i * P, hy(210), 0.42, '#e8d27a') + circ(hx(541) + i * P, hy(240), 0.42, '#e8d27a');
    s += rect(hx(1217), hy(336), 20.1, 29.9, '#25282a', 'rx="4"') + rect(hx(1245), hy(362), 15, 25.4, '#3b3f42', 'rx="7" stroke="#8b9094" stroke-width=".5"') + circ(hx(1333), hy(509), 3.8, '#1b1d1f') + txt(hx(1333), hy(668), 'SPEAKER', 1.4, '#c9ced1');
    s += [[1254, 220, 1], [1411, 220, 1], [1254, 800, 0], [1411, 800, 0]].map(([x, y, u]) => xh(hx(x), hy(y), u)).join('');
    s += [['M0', 1219, 285], ['M1', 1450, 285], ['M3', 1219, 748], ['M2', 1450, 748]].map(([m, x, y]) => txt(hx(x), hy(y), m, 2, silk, 'font-weight="700"')).join('');
    s += rect(hx(1307), hy(197), 4.5, 4.1, '#fbfbf8', 'stroke="#555" stroke-width=".2"');
    s += rect(hx(452), hy(473), 7.3, 9.8, '#fbfbf8', 'stroke="#555" stroke-width=".25"') + rect(hx(452), hy(490), 4, 1.8, '#d5d5ce') + rect(hx(452), hy(551), 4, 1.8, '#d5d5ce');
    s += `<text transform="translate(${r2(hx(588))} ${r2(hy(530))}) rotate(-90)" font-size="1.7" fill="${silk}" text-anchor="middle">BAT 3-pin</text>`;
    s += rect(hx(524), hy(765), 9, 7.3, '#cdd1d4', 'stroke="#555" stroke-width=".25" rx=".8"') + txt(hx(576), hy(752), 'USB-C CHARGE IN', 1.3, silk);
    s += rect(hx(453), hy(262), 4.3, 6, '#efe9d0', 'stroke="#777" stroke-width=".2"') + txt(hx(540), hy(300), 'I2C', 1.3, silk);
    s += [[471, 396, 'USR'], [854, 654, 'ZERO']].map(([x, y, n]) => rect(hx(x) - 1.6, hy(y) - 2.3, 3.2, 4.6, '#d9dde0', 'stroke="#666" stroke-width=".2"') + rect(hx(x) - 1, hy(y) - 1.4, 2, 2.8, '#fff', 'rx="1" stroke="#666" stroke-width=".15"') + txt(hx(x) + (n === 'USR' ? 3.2 : 0), hy(y) + (n === 'USR' ? 0.5 : -2.9), n, 1.2, silk)).join('');
    s += rect(hx(452), hy(697), 3.2, 4.8, '#25282a') + rect(hx(440), hy(714), 1, 1.9, '#999') + txt(hx(512), hy(730), 'PWR', 1.3, silk);
    s += [[465, 450], [483, 450], [459, 621], [459, 671]].map(([x, y]) => rect(hx(x) - 0.45, hy(y) - 1.1, 0.9, 2.2, '#fff', 'stroke="#777" stroke-width=".12"')).join('');
    s += rect(hx(991), hy(325), 5.4, 6.3, '#1c1e20') + [0, 1, 2, 3].map((i) => rect(hx(1008), hy(334 + i * 15), 2.4, 0.8, '#eee')).join('');
    s += rect(hx(566), hy(300), 10.1, 10.1, '#e9edec', 'stroke="#aaa" stroke-width=".2"') + txt(hx(625), hy(364), '1040', 2.6, '#8b9296');
    s += chip(hx(941), hy(585), 7, 7, 'MCU', 1.5) + chip(hx(613), hy(631), 4.1, 4.1) + chip(hx(642), hy(443), 5, 3.9) + chip(hx(740), hy(552), 3.6, 6.5);
    s += [[1237, 271], [1372, 271], [1237, 700], [1372, 700]].map(([x, y]) => chip(hx(x), hy(y), 5.1, 4)).join('');
    s += rect(hx(885), hy(324), 6.1, 3.5, '#fbfbf8', 'stroke="#555" stroke-width=".2"') + txt(hx(845), hy(352), 'RGB', 1.2, silk);
    s += txt(hx(820), hy(452), 'Fusion HAT+', 3.2, '#747b80', 'font-weight="600"');
    s += [688, 717, 747].map((x) => rect(hx(x) - 1.27, hy(791) - 1.27, 2.5, 2.5, '#25282a', 'rx=".3"') + circ(hx(x), hy(791), 0.4, '#e8d27a')).join('') + txt(hx(717), hy(768), 'RPI STATE', 1.2, silk);
    // silkscreen for the plug blocks
    s += [['22', 833], ['27', 862], ['4', 892], ['17', 922]].map(([g, x]) => txt(hx(x), hy(738), g, 1.7, '#111', 'font-weight="700"')).join('');
    s += [0, 1, 2, 3].map((i) => txt(hx(980 + i * 29.5), hy(738), 'A' + i, 1.5, silk)).join('');
    s += [['SIG', 757], ['3V3', 786], ['-', 816]].map(([n, y]) => txt(hx(951), hy(y) + 0.5, n, 1.2, '#111', 'font-weight="700"')).join('');
    s += txt(hx(877), hy(720), 'DIGITAL', 1.5, '#111', 'font-weight="700"') + txt(hx(1025), hy(720), 'ANALOG', 1.5, silk);
    s += rect(hx(1098), hy(596), 9, 10.6, '#e6dcff', 'rx=".6"');
    s += [701, 671, 642, 612, 553, 524, 495, 465, 406, 377, 347, 318].map((y, i) => txt(hx(1092), hy(y) + 0.5, 'P' + i, 1.4, i < 4 ? '#4b1fa8' : silk, i < 4 ? 'font-weight="700"' : '')).join('');
    s += [435, 583].map((y) => txt(hx(1120), hy(y) + 0.4, 'SIG', 1.1, silk) + txt(hx(1150), hy(y) + 0.4, '5V', 1.1, silk) + txt(hx(1180), hy(y) + 0.4, '-', 1.1, silk)).join('');
    s += txt(hx(752), hy(284), 'I2C  - 3V3 SDA SCL', 1, silk) + txt(hx(752), hy(359), 'UART - 3V3 TX RX', 1, silk) + txt(hx(970), hy(284), 'SPI - 3V3 MO MI SCK CS BSY', 1, silk);
    return s;
  }

  // ---------------------------------------------------------------- TT gear motor, seen from above (shaft points sideways)
  const ttPins = (side) => {
    const x = side < 0 ? 12.5 : 5.5;
    const o = { portId: 'leads', portClass: 'motor_lead', connector: 'motor 2-pin plug on leads', exit: [-side, 0], allowedKinds: ['motor'], unverified: true, notes: 'Lead position is an estimate. Lead order only changes spin direction.' };
    return [pin('l1', 'lead 1 (red)', 'a', x, 62, { ...o, required: true }), pin('l2', 'lead 2 (black)', 'b', x, 65.4, { ...o, required: true })];
  };
  function drawTT(side) {
    const wx = side < 0 ? -28.5 : 20.5;
    return `<g opacity=".8">${rect(wx, 11 - 32.5, 26, 65, '#303438', 'rx="3" stroke="#111" stroke-width=".3" stroke-dasharray="1.6 1"')}${Array.from({ length: 12 }, (_, i) => rect(wx + 1, -19 + i * 5.2, 24, 1.1, '#4b5156')).join('')}${txt(wx + 13, 12, 'wheel (size unconfirmed)', 1.9, '#fff', `transform="rotate(-90 ${wx + 13} 12)"`)}</g>`
      + rect(side < 0 ? -9 : 18, 8.3, 9, 5.4, '#f2f2ee', 'stroke="#777" stroke-width=".25"')
      + rect(0, 0, 18, 37, '#f2b51d', 'rx="1.5" stroke="#8d6500" stroke-width=".3"') + rect(1.4, 2, 15.2, 33, 'none', 'stroke="#c98f07" stroke-width=".35" rx="1"') + circ(3.2, 33, 1.5, '#8d6500') + circ(14.8, 33, 1.5, '#8d6500')
      + txt(9, 21, 'TT', 3.2, '#6b4d00', 'font-weight="700"') + txt(9, 25, 'gearbox', 2, '#6b4d00')
      + rect(1.5, 37, 15, 25, '#c6cacd', 'stroke="#777" stroke-width=".3" rx="1.2"') + rect(1.5, 44, 15, 3, 'rgba(255,255,255,.7)') + rect(2.5, 62, 13, 5, '#2b2e31', 'rx=".6"') + rect(6.7, 67, 4.6, 3, '#c6cacd');
  }

  // ---------------------------------------------------------------- small modules
  const modPins = (names, x0, y, o) => names.map(([id, label, role, extra], i) => pin(id, label, role, x0 + i * P, y, { portId: 'header', portClass: 'module', connector: '3-pin male header', required: true, unverified: true, ...o, ...extra }));
  const irPins = modPins([
    ['gnd', 'GND', 'gnd', {}],
    ['vcc', 'VCC', 'vcc', { direction: 'power_in', voltage: '3.3V' }],
    ['out', 'OUT', 'sig', { kind: 'signal', direction: 'output', allowedKinds: ['digital'], forbiddenKinds: ['pwm_servo', 'power', 'ground', 'motor'] }],
  ], 5, 2.4, { exit: [0, -1], notes: 'Order GND/VCC/OUT follows your spec, not a photo. Read the silkscreen on the module.' });
  const drawIR = () => rect(0, 0, 15, 24, '#20242a', 'rx="1" stroke="#888" stroke-width=".3" stroke-dasharray="1.4 .9"')
    + rect(3.7, 1.1, 7.7, 2.6, '#111') + ['GND', 'VCC', 'OUT'].map((n, i) => txt(5 + i * P, 5.7, n, 1.15)).join('')
    + rect(10.6, 9, 1.6, 2.4, '#ff5a4d', 'rx=".3"') + txt(11.4, 13.1, 'LED', 1.1, '#ccc')
    + rect(4.7, 15.4, 5.6, 5.6, '#101214', 'rx=".4" stroke="#555" stroke-width=".2"') + `<path d="M4.7 21A2.8 2.8 0 0 0 10.3 21Z" fill="#33383d" stroke="#777" stroke-width=".2"/>`
    + txt(7.5, 9.6, '38 kHz', 1.4, '#ccc') + txt(7.5, 27.6, 'sees this way ▼', 1.8, '#444');
  const hxPins = modPins([
    ['gnd', 'GND', 'gnd', {}],
    ['vcc', 'VCC', 'vcc', { direction: 'power_in', voltage: '5V' }],
    ['dat', 'DAT', 'sig', { kind: 'signal', direction: 'input', voltage: '3.3-5V', allowedKinds: ['digital'], forbiddenKinds: ['power', 'ground', 'motor', 'pwm_servo'] }],
  ], 5, 2.4, { exit: [0, -1], notes: 'Pin names are documented; the left-to-right order here is not. Read the silkscreen.' });
  const drawHX = () => rect(0, 0, 15, 24, '#20242a', 'rx="1" stroke="#888" stroke-width=".3" stroke-dasharray="1.4 .9"')
    + rect(3.7, 1.1, 7.7, 2.6, '#111') + ['GND', 'VCC', 'DAT'].map((n, i) => txt(5 + i * P, 5.7, n, 1.15)).join('')
    + rect(3.2, 9.4, 3, 1.6, '#111', 'stroke="#aaa" stroke-width=".15"') + txt(4.7, 10.7, '221', 1, '#eee') + txt(10.4, 11, 'HX-53', 1.7, '#fff', 'font-weight="700"')
    + rect(4.9, 16, 5.2, 5, '#dff1ff', 'opacity=".95" stroke="#88a" stroke-width=".2"') + `<path d="M4.9 21A2.6 2.8 0 0 0 10.1 21Z" fill="#eef8ff" stroke="#88a" stroke-width=".2"/>` + txt(7.5, 27.6, 'IR out ▼', 1.8, '#444');
  const hwPins = [['vcc', 'VCC', 'vcc', { direction: 'power_in', voltage: '3.3-5V' }], ['gnd', 'GND', 'gnd', {}], ['out', 'OUT', 'sig', { kind: 'signal', direction: 'output', allowedKinds: ['digital'] }]]
    .map(([id, l, role, e], i) => pin(id, l, role, 30.6, 3.9 + i * P, { exit: [1, 0], portId: 'header', portClass: 'module', connector: '3-pin right-angle male header', required: true, ...e, notes: 'Order VCC / GND / OUT from SunFounder\'s photo of this module.' }));
  const drawHW = () => rect(0, 0, 32, 14, '#1c5f9e', 'rx=".5" stroke="#0c3760" stroke-width=".25"')
    + rect(-8, 1, 8.6, 5, '#17191b', 'rx="2.5"') + rect(-8, 7.6, 8.6, 5, '#e8f4fb', 'rx="2.5" stroke="#8aa" stroke-width=".2"') + txt(-4, 0.2, 'black receiver', 1.3, '#444') + txt(-4, 14.6, 'clear emitter', 1.3, '#444')
    + rect(12, -1, 7.2, 7.2, '#2f7fd6', 'stroke="#0c3760" stroke-width=".25"') + circ(15.6, 2.4, 2.1, '#e9eef2') + rect(14, 2.1, 3.2, 0.6, '#667') + chip(13.4, 7.4, 4.2, 5, 'LM393', 1)
    + hole(24.3, 7, 1.5, '#1c5f9e') + rect(21.5, 1.4, 3, 1.4, '#bfe8c8') + rect(21.5, 11, 3, 1.4, '#ffd0c8') + rect(29.3, 2.6, 2.6, 7.7, '#111')
    + ['VCC', 'GND', 'OUT'].map((n, i) => txt(27.7, 4.4 + i * P, n, 1.15)).join('') + txt(6.6, 7.6, 'HW-201', 1.7, '#fff', 'font-weight="700"');

  // ---------------------------------------------------------------- ESP32-S3 (Espressif DevKitC-1 pin order, pin 1 at the antenna end)
  const L = ['3V3', '3V3', 'RST', '4', '5', '6', '7', '15', '16', '17', '18', '8', '3', '46', '9', '10', '11', '12', '13', '14', '5Vin', 'GND'];
  const R = ['GND', 'TX 43', 'RX 44', '1', '2', '42', '41', '40', '39', '38', '37', '36', '35', '0', '45', '48', '47', '21', '20', '19', 'GND', 'GND'];
  const espPin = (n, i, right) => {
    const role = n === 'GND' ? 'gnd' : n === '3V3' || n === '5Vin' ? 'vcc' : 'sig', num = n.replace(/\D+/g, '');
    const id = role === 'sig' ? (n === 'RST' ? 'rst' : 'io' + num) : `${n.toLowerCase()}_${right ? 'r' : 'l'}${i + 1}`;
    return pin(id, role === 'sig' && n !== 'RST' ? 'GPIO' + num : n, role, right ? 24.13 : 1.27, 7 + i * P, {
      exit: [right ? 1 : -1, 0], portId: right ? 'right edge' : 'left edge', portClass: 'esp_header', connector: 'male header (takes Dupont female)',
      ...(role === 'vcc' ? { voltage: n === '5Vin' ? '5V' : '3.3V' } : {}),
      ...(n === '5Vin' ? { notes: 'On YD-style clones this pin only carries USB 5V when the IN-OUT solder pad is bridged. Check with a meter.' } : {}),
    });
  };
  const espPins = [...L.map((n, i) => espPin(n, i, false)), ...R.map((n, i) => espPin(n, i, true)),
    pin('usb_l', 'USB-C (left)', 'usb', 7.4, 68, { connector: 'USB-C female', portClass: 'usb_device', portId: 'USB-C left', unverified: true, notes: 'Which port is USB and which is COM is not confirmed for this board.' }),
    pin('usb_r', 'USB-C (right)', 'usb', 18, 68, { connector: 'USB-C female', portClass: 'usb_device', portId: 'USB-C right', unverified: true })];
  const drawESP = () => rect(0, 5.9, 25.4, 62.8, '#1c1f22', 'rx="1" stroke="#999" stroke-width=".3" stroke-dasharray="1.6 1"')
    + rect(3.7, 0, 18, 6.2, '#2c3136') + `<path d="M5 5V1.4H8V4H11V1.4H14V4H17V1.4H20V5" fill="none" stroke="#c9a94a" stroke-width=".7"/>`
    + rect(3.7, 6.2, 18, 19.3, '#c3c7ca', 'stroke="#777" stroke-width=".2" rx=".4"') + txt(12.7, 14, 'ESP32-S3', 2.4, '#333', 'font-weight="700"') + txt(12.7, 17, 'WROOM-1', 1.9, '#333')
    + chip(9.4, 47, 5, 5) + [[8.3, 'BOOT'], [17, 'RST']].map(([x, n]) => rect(x - 1.7, 55, 3.4, 3, '#d9dde0') + circ(x, 56.5, 0.9, '#333') + txt(x, 54.4, n, 1.2, '#ddd')).join('')
    + [7.4, 18].map((x) => rect(x - 4.5, 61.4, 9, 7.6, '#cdd1d4', 'rx="1" stroke="#666" stroke-width=".25"') + txt(x, 66, 'USB-C', 1.7, '#444')).join('')
    + L.map((n, i) => `<text x="3" y="${r2(7.55 + i * P)}" font-size="1.5" fill="${/^(13|14|5Vin|GND)$/.test(n) && i > 17 ? '#ffe14d' : '#fff'}">${n}</text>`).join('')
    + R.map((n, i) => `<text x="22.4" y="${r2(7.55 + i * P)}" font-size="1.5" fill="#fff" text-anchor="end">${n}</text>`).join('')
    + rect(-0.5, 7 + 18.5 * P, 0.6, 3 * P, '#ffe14d');

  // ---------------------------------------------------------------- camera, battery, charger, servo
  const c920Pins = [pin('usb', 'USB plug', 'usb', 47, 30, { connector: 'USB-A male on fixed cable', portClass: 'usb_plug', exit: [0, 1], required: true, allowedKinds: ['usb'], unverified: true, notes: 'Where the cable leaves the body is an estimate.' })];
  const drawC920 = () => rect(27, 22, 40, 49, '#33383c', 'rx="3" opacity=".9"') + rect(31, 60, 32, 9, '#22262a', 'rx="2"') + txt(47, 52, 'monitor clip', 2.6, '#c5cbd0')
    + rect(0, 3, 94, 24, '#1d2023', 'rx="11" stroke="#000" stroke-width=".3"') + rect(33, 0, 28, 10, '#2c3135', 'rx="4"') + rect(38, -1.2, 18, 3.4, '#556a7d', 'rx="1.6"')
    + txt(47, 18, 'logitech  C920', 3.4, '#dfe4e8') + [17, 77].map((x) => rect(x - 4, 5, 8, 1, '#555') + rect(x - 4, 7, 8, 1, '#555')).join('') + `<path d="M40 -2 26 -11M54 -2 68 -11" stroke="#1769d2" stroke-width=".7" stroke-dasharray="1.6 1.2"/>` + txt(47, -4.6, 'lens ▲', 3, '#1769d2');
  const battPins = [['gnd', 'GND lead', 'gnd', 14.5], ['mid', 'middle (balance) lead', 'mid', 18.5], ['vcc', 'VCC lead', 'vcc', 22.5]].map(([id, l, role, y]) =>
    pin(id, l, role, 36, y, { kind: 'battery', voltage: 'battery', direction: role === 'gnd' ? 'ground' : role === 'vcc' ? 'power_out' : 'passive', connector: 'XH2.54 3-pin female on leads', portId: 'plug', portClass: 'battery_plug', allowedKinds: ['battery'], required: true, unverified: true, exit: [1, 0], notes: 'Plug order GND / middle / VCC is from SunFounder\'s photo of its own pack. On that pack all three leads are black.' }));
  const drawBatt = () => rect(0, 0, 37, 67, '#2380d8', 'rx="8" stroke="#0d4b87" stroke-width=".3"') + rect(18, 2, 0.8, 63, '#1a6cbb') + rect(2, 0.6, 33, 3, '#3f6f5c', 'rx="1.5"')
    + txt(18.5, 34, '2 x 18650', 4, '#fff', 'font-weight="700"') + txt(18.5, 40, '7.4 V Li-ion', 3, '#e3f0ff') + rect(31.5, 12.5, 5.5, 12, '#f5f5f0', 'stroke="#666" stroke-width=".25"');
  const drawCharger = () => rect(0, 0, 34, 28, '#fafafa', 'rx="4" stroke="#888" stroke-width=".3" stroke-dasharray="1.6 1"') + txt(17, 13, 'USB-C', 4, '#333', 'font-weight="700"') + txt(17, 18, 'charger 5V', 3, '#333') + rect(12.5, -1.5, 9, 3, '#cdd1d4', 'rx="1" stroke="#777" stroke-width=".2"');
  const servoPins = [['gnd', 'GND (brown)', 'gnd', {}], ['vcc', 'V+ (red)', 'vcc', { direction: 'power_in', voltage: '5V' }], ['sig', 'signal (orange)', 'sig', { kind: 'pwm_servo', direction: 'input', voltage: '3.3-5V', allowedKinds: ['pwm_servo'], forbiddenKinds: ['motor', 'power', 'ground'] }]]
    .map(([id, l, role, e], i) => pin(id, l, role, 4.2, 3.4 + i * 2.5, { exit: [-1, 0], portId: 'plug', portClass: 'servo_plug', connector: 'servo 3-pin female on leads', required: true, ...e, notes: 'Colours are the usual SG90 set. Some clones use others.' }));
  const drawServo = () => rect(0, 2.4, 32.2, 7, '#2a78c8', 'rx=".6"') + circ(2.4, 5.9, 1, '#f3f4f0') + circ(29.8, 5.9, 1, '#f3f4f0')
    + rect(4.6, 0, 22.8, 11.8, '#3b8fe0', 'rx=".8" stroke="#17518e" stroke-width=".25"') + circ(21.4, 5.9, 5.6, '#4fa0ee', 'stroke="#17518e" stroke-width=".25"') + `<path d="M20 5.9 20.4 -8.5A1.2 1.2 0 0 1 22.4 -8.5L22.8 5.9Z" fill="#fff" stroke="#888" stroke-width=".2"/>` + circ(21.4, 5.9, 1.8, '#fff', 'stroke="#888" stroke-width=".2"') + txt(12, 6.7, '9g servo', 2, '#fff');
  const drawBox = (c) => rect(0, 0, c.w, c.h, '#e9e4d8', 'rx="1" stroke="#776" stroke-width=".3" stroke-dasharray="1.4 1"');

  const SF = 'https://docs.sunfounder.com/projects/fusion-hat/en/latest/hardware/';
  const PARTS = {
    pi3b: { name: 'Raspberry Pi 3 Model B', group: 'board', w: 85, h: 56, prov: 'manufacturer', pins: piPins, draw: drawPi, flip: true, status: 'verified',
      dimNote: '85 x 56 mm board, holes 58 x 49 mm, connector centres all from Raspberry Pi\'s mechanical drawing RPI-3B-V1_2.', measure: '',
      sources: [['Raspberry Pi 3 Model B mechanical drawing', 'https://datasheets.raspberrypi.com/rpi3/raspberry-pi-3-b-mechanical-drawing.pdf']] },
    fusion_hat: { name: 'SunFounder Fusion HAT+', group: 'board', w: 88.5, h: 56, prov: 'photo_estimated', pins: hatPins, draw: drawHat, flip: true, status: 'verified',
      dimNote: 'SunFounder prints no size. Scaled from its pinout drawing using the 58 mm hole spacing; expect about ±0.5 mm. Port order and column order are SunFounder\'s.', measure: 'Board length along the header edge, and which end of the BAT socket is GND.',
      sources: [['Fusion HAT+ interfaces and pinout', SF + 'interfaces.html'], ['Fusion HAT+ features', SF + 'features.html']] },
    tt_motor_left: { name: 'TT gear motor (left wheel)', group: 'robot', w: 18, h: 70, prov: 'manufacturer', pins: ttPins(-1), draw: () => drawTT(-1), status: 'verified',
      dimNote: '70 x 22 x 18 mm is Adafruit\'s listing for a TT gearbox motor, drawn here from above (70 x 18). Your motor\'s brand is not confirmed. Shaft, lead and wheel positions are estimates.', measure: 'Wheel diameter and width, lead length.', sources: [['Adafruit TT motor 3777', 'https://www.adafruit.com/product/3777']] },
    tt_motor_right: { name: 'TT gear motor (right wheel)', group: 'robot', w: 18, h: 70, prov: 'manufacturer', pins: ttPins(1), draw: () => drawTT(1), status: 'verified',
      dimNote: '70 x 22 x 18 mm is Adafruit\'s listing for a TT gearbox motor, drawn here from above (70 x 18). Your motor\'s brand is not confirmed. Shaft, lead and wheel positions are estimates.', measure: 'Wheel diameter and width, lead length.', sources: [['Adafruit TT motor 3777', 'https://www.adafruit.com/product/3777']] },
    ir_receiver: { name: 'IR receiver module', group: 'robot', w: 15, h: 24, prov: 'unknown', pins: irPins, draw: drawIR, flip: true, status: 'unverified',
      dimNote: 'No source gives this module\'s size. The outline is a placeholder; only the 2.54 mm pin pitch is real.', measure: 'PCB length and width, pin order on the silkscreen, module name.', sources: [['Vishay TSOP382 receiver (for the bare 38 kHz part: OUT, GND, VS)', 'https://www.vishay.com/docs/82491/tsop382.pdf']] },
    hx53: { name: 'HX-53 IR transmitter', group: 'dock', w: 15, h: 24, prov: 'unknown', pins: hxPins, draw: drawHX, flip: true, status: 'unverified',
      dimNote: 'No source gives this module\'s size. The outline is a placeholder; only the 2.54 mm pin pitch is real.', measure: 'PCB length and width, left-to-right pin order, resistor marking.', sources: [['Build notes on HX-53 variants', 'https://github.com/frviana/esp32-ir-learn-repeat']] },
    hw201: { name: 'HW-201 IR obstacle sensor', group: 'other', w: 32, h: 14, prov: 'manufacturer', pins: hwPins, draw: drawHW, flip: true, status: 'suspect',
      dimNote: '32 x 14 mm PCB, from SunFounder\'s page for the same LM393 module. Other sellers list up to 48 mm including the LEDs.', measure: '', sources: [['SunFounder IR obstacle module', 'https://docs.sunfounder.com/projects/umsk/en/latest/01_components_basic/08-component_ir_obstacle.html']] },
    esp32s3: { name: 'ESP32-S3 dev board', group: 'dock', w: 25.4, h: 68.7, prov: 'unknown', pins: espPins, draw: drawESP, flip: true, status: 'unverified',
      dimNote: 'Outline and 22.86 mm row spacing are Espressif\'s DevKitC-1, used as a stand-in. A "5Vin" label means yours is a clone, and clones are often wider. Pin order 13, 14, 5V, GND is the same on both.', measure: 'Board length and width, distance between the two pin rows, IN-OUT pad open or bridged.',
      sources: [['Espressif KiCad footprint', 'https://github.com/espressif/kicad-libraries'], ['YD-ESP32-S3 pin and jumper notes', 'https://github.com/profharris/YD-ESP32-S3_ESP32-S3-WROOM-1_Dev']] },
    c920: { name: 'Logitech C920', group: 'robot', w: 94, h: 71, prov: 'manufacturer', pins: c920Pins, draw: drawC920, status: 'unverified',
      dimNote: '94 mm wide, 71 mm deep with the clip, 43.3 mm tall, from Logitech. Split between body and clip is an estimate.', measure: 'Depth of the body if the clip has been removed.', sources: [['Logitech C920 specifications', 'https://www.logitech.com/en-us/products/webcams/c920-pro-hd-webcam.html']] },
    battery: { name: 'Battery pack (2 x 18650)', group: 'power', w: 37, h: 67, prov: 'photo_estimated', pins: battPins, draw: drawBatt, status: 'unverified',
      dimNote: 'Two 18 x 65 mm cells plus wrap. SunFounder prints no pack size.', measure: 'Pack length, width, lead length, and lead order at the plug with a multimeter.', sources: [['SunFounder battery page', SF + 'battery.html']] },
    usb_charger: { name: 'USB-C charger', group: 'power', w: 34, h: 28, prov: 'unknown', pins: [pin('out', 'USB-C plug', 'usb', 17, -1, { direction: 'power_out', connector: 'USB-C male', portClass: 'usb_source', exit: [0, -1], notes: '5V/3A needed by the HAT.' })], draw: drawCharger, status: 'unverified',
      dimNote: 'Generic charger, placeholder outline.', measure: 'Only matters if it rides on the robot.', sources: [] },
    servo: { name: 'Micro servo', group: 'robot', w: 32.2, h: 11.8, prov: 'datasheet', pins: servoPins, draw: drawServo, status: 'unverified',
      dimNote: '32.2 mm across the ears, 11.8 mm wide: SG90-class datasheets, which differ by about 1 mm. Your servo model is not confirmed.', measure: 'Model name on the sticker, lead length.', sources: [['Fusion HAT+ servo compatibility', SF + 'features.html']] },
    generic: { name: 'New part', group: 'other', w: 30, h: 20, prov: 'unknown', pins: [], draw: null, flip: true, status: 'planned', dimNote: 'Enter the measured size.', measure: 'Length, width and pin positions.', sources: [] },
  };

  // Heights in mm. zMm is the underside above the floor the robot stands on, or, for a stacked board, the gap above the
  // board below. thickMm is the bare board, or the whole body for parts without one. [z, thickness, thickness source, note]
  const HEIGHTS = {
    pi3b: [50, 1.4, 'photo_estimated', 'Connector heights above the board are from Raspberry Pi\'s drawing: USB 16, Ethernet 13.5, header 8.5, HDMI 6.5 mm. The board thickness is an estimate.'],
    fusion_hat: [68, 1.6, 'photo_estimated', 'The HAT reaches over the Pi\'s 16 mm tall USB ports, so the gap between the boards has to be at least 16 mm. Heights of its sockets are estimates.'],
    tt_motor_left: [21.5, 22, 'manufacturer', '22 mm is Adafruit\'s listing. The height above the floor assumes a 65 mm wheel.'],
    tt_motor_right: [21.5, 22, 'manufacturer', '22 mm is Adafruit\'s listing. The height above the floor assumes a 65 mm wheel.'],
    ir_receiver: [40, 1.6, 'unknown', ''], hx53: [40, 1.6, 'unknown', 'Should face the receivers, so it starts at their height.'], hw201: [40, 1.6, 'unknown', ''],
    esp32s3: [5, 1.6, 'unknown', ''], c920: [110, 43.3, 'manufacturer', '43.3 mm is Logitech\'s height, clip included.'],
    battery: [50, 19, 'photo_estimated', 'One 18 mm cell plus wrap.'], usb_charger: [0, 25, 'unknown', ''],
    servo: [80, 26, 'datasheet', 'SG90-class body, 26 mm without the horn. Datasheets differ by a few mm.'], generic: [40, 5, 'unknown', ''],
  };
  const STACK_GAP = 17;
  function heightsFor(type, position, stacked) {
    const h = HEIGHTS[type] || HEIGHTS.generic;
    return { zMm: stacked ? STACK_GAP : position === 'tilt' && type === 'servo' ? 110 : h[0], thickMm: h[1], zProvenance: 'unknown', thickProvenance: h[2] };
  }

  let n = 0;
  const uid = (p) => `${p}_${Date.now().toString(36)}${(n++).toString(36)}`;
  function make(type, o = {}) {
    const t = PARTS[type];
    return Object.assign({ id: o.id || uid('c'), name: t.name, type, group: t.group, xMm: 0, yMm: 0, rotationDeg: 0, widthMm: t.w, heightMm: t.h, dimensionProvenance: t.prov, status: t.status, notes: '', pins: JSON.parse(JSON.stringify(t.pins)), locked: false, flipped: false, position: '' }, heightsFor(type, o.position, o.stackedOn), o);
  }

  // The robot as it is wired today. Statuses are the ones Vesper's owner reported, not test results from this app.
  function defaultScene(dockIp) {
    const components = [
      make('c920', { id: 'cam', xMm: 103, yMm: 22, notes: 'Previously verified. Check the USB plug is back in.' }),
      make('battery', { id: 'bat', name: 'Battery pack', xMm: 54, yMm: 122 }),
      make('tt_motor_left', { id: 'motL', name: 'Left wheel motor', xMm: 32, yMm: 112, position: 'left', notes: 'Physical port M1 verified.' }),
      make('tt_motor_right', { id: 'motR', name: 'Right wheel motor', xMm: 256, yMm: 112, position: 'right', notes: 'Physical port M0 verified.' }),
      make('servo', { id: 'pan', name: 'Gimbal pan servo', xMm: 222, yMm: 36, position: 'pan', notes: 'Was on P2. Replugged since, so check it.' }),
      make('servo', { id: 'tilt', name: 'Gimbal tilt servo', xMm: 222, yMm: 72, position: 'tilt', notes: 'Was on P1. Replugged since, so check it.' }),
      make('pi3b', { id: 'pi', xMm: 112, yMm: 124, frontEdge: 'unknown' }),
      make('fusion_hat', { id: 'hat', name: 'Fusion HAT+', xMm: 112, yMm: 124, stackedOn: 'pi' }),
      make('ir_receiver', { id: 'irL', name: 'Left IR receiver', xMm: 82, yMm: 252, position: 'left', notes: 'Detects the dock beacon.' }),
      make('ir_receiver', { id: 'irC', name: 'Center IR receiver', xMm: 146, yMm: 252, position: 'center' }),
      make('ir_receiver', { id: 'irR', name: 'Right IR receiver', xMm: 210, yMm: 252, position: 'right' }),
      make('usb_charger', { id: 'chg', xMm: 32, yMm: 240, notes: 'Plugged in only to charge.' }),
      make('esp32s3', { id: 'esp', name: 'ESP32-S3 dock controller', xMm: 374, yMm: 40, notes: `Wi-Fi name vesper-dock. ${dockIp ? 'Last IP ' + dockIp + '.' : 'Last IP: add it here (left out of the public repo).'} UDP port 4210. Beacon: 38 kHz carrier, 100 ms on/off, off by default, auto-off after 120 s.` }),
      make('hx53', { id: 'hx', name: 'HX-53 dock beacon', xMm: 346, yMm: 148, position: 'dock' }),
    ];
    const wires = [];
    const w = (id, a, ap, b, bp, label, color, status, notes, cableId, bends, o) => wires.push(Object.assign({ id, fromComponentId: a, fromPinId: ap, toComponentId: b, toPinId: bp, label, color, status, notes, cableId, cableType: 'Dupont jumper', bendPointsMm: bends.map(([xMm, yMm]) => ({ xMm, yMm })), checked: false, overrides: [] }, o));
    const xh2 = { cableType: '2-wire motor cable, XH2.54' };
    w('mL1', 'motL', 'l1', 'hat', 'm1_a', 'Left motor lead 1', '#d62a22', 'verified', 'Port verified. Lead order not recorded.', 'motL', [[50, 111], [185, 108]], xh2);
    w('mL2', 'motL', 'l2', 'hat', 'm1_b', 'Left motor lead 2', '#222222', 'verified', 'Port verified. Lead order not recorded.', 'motL', [[47.5, 108], [188, 105]], xh2);
    w('mR1', 'motR', 'l1', 'hat', 'm0_a', 'Right motor lead 1', '#d62a22', 'verified', 'Port verified. Lead order not recorded.', 'motR', [[236, 150], [208, 114]], xh2);
    w('mR2', 'motR', 'l2', 'hat', 'm0_b', 'Right motor lead 2', '#222222', 'verified', 'Port verified. Lead order not recorded.', 'motR', [[233, 152], [207, 117]], xh2);
    [['L', '4', 'Left', 'left', [[104, 222], [147, 196]], 0], ['C', '27', 'Center', 'center', [[151, 226]], 0], ['R', '22', 'Right', 'right', [[204, 222], [150, 206]], 1]].forEach(([k, g, nm, , bends]) =>
      [['gnd', 'gnd', 'GND', '#222222'], ['vcc', 'vcc', 'VCC', '#d62a22'], ['out', 'sig', 'OUT', '#e8b800']].forEach(([p, c, n2, col], i) =>
        w(`ir${k}_${p}`, 'ir' + k, p, 'hat', `d${g}_${c}`, `${nm} IR ${n2}`, col, 'verified', k === 'L' && p === 'out' ? 'Verified detecting the beacon.' : 'Verified.', 'ir' + k, bends.map(([x, y]) => [x + i * 2, y + (k === 'R' ? -i : i) * 1.6]))));
    w('cam_usb', 'cam', 'usb', 'pi', 'usb_a_up', 'Camera USB', '#5b6168', 'unverified', 'Which of the four USB ports is not recorded. Check the reconnection.', 'cam', [[160, 100], [206, 104], [211, 126]], { cableType: 'USB-A' });
    [['gnd', 'bat_1', 'Battery GND', '#222222'], ['mid', 'bat_2', 'Battery middle', '#7b838a'], ['vcc', 'bat_3', 'Battery VCC', '#d62a22']].forEach(([p, h, l, col]) => w('bat_' + p, 'bat', p, 'hat', h, l, col, 'unverified', 'Confirm lead order at the plug with a multimeter.', 'bat', [], { cableType: 'XH2.54 3-pin' }));
    w('chg_usb', 'chg', 'out', 'hat', 'usbc', 'Charging cable', '#f2f2ee', 'unverified', 'Input only. Not USB host, not an output.', 'chg', [[52, 214], [122, 206]], { cableType: 'USB-C' });
    [['pan', 'p2', 'Pan'], ['tilt', 'p1', 'Tilt']].forEach(([c, port, l], k) => [['gnd', 'GND', '#7a4a22'], ['vcc', 'V+', '#d62a22'], ['sig', 'signal', '#f07a13']].forEach(([p, n2, col], i) =>
      w(`${c}_${p}`, c, p, 'hat', `${port}_${p}`, `${l} servo ${n2}`, col, 'unverified', 'Unverified after replug.', c, [[216 - k * 6 - i * 1.9, 98 + k * 4], [210 - k * 5 - i * 1.5, 156 + k * 3.5 - i * 0.6]], { cableType: 'Servo 3-pin' })));
    [['dat', 'io14', 'Beacon DAT', '#e8b800'], ['vcc', '5vin_l21', 'Beacon VCC', '#d62a22'], ['gnd', 'gnd_l22', 'Beacon GND', '#222222']].forEach(([p, e, l, col], i) =>
      w('hx_' + p, 'hx', p, 'esp', e, l, col, 'unverified', 'The left receiver detected the beacon, so this has worked. Confirm against the board.', 'hx', [[360 - i * 2.4, 118 + i * 2.5]]));
    return { app: 'vesper-wiring', schema: 3, units: 'mm', components, wires, savedAt: 0 };
  }

  const api = { HEIGHTS, STACK_GAP, heightsFor, PARTS, make, defaultScene, uid, drawBox };
  if (typeof module !== 'undefined') module.exports = api; else root.VParts = api;
})(typeof window === 'undefined' ? globalThis : window);
