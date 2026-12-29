# Vesper wiring workbench

A to-scale wiring bench for the Vesper robot and its dock. Open `/wiring/` on the site, or open `wiring/index.html` from disk. There is no build step. The 3D view needs a web address: browsers do not load modules from disk, so there the page stays in 2D.

| File | What it holds |
|---|---|
| `parts.js` | Every part: size, where the size came from, pins in mm, drawing, and the default Vesper scene |
| `model.js` | Geometry, wire routes, the wiring rules (`validate`), and import checks (`parseScene`). No DOM |
| `app.js` | Canvas, side panel, popups, saving, export |
| `view3d.js` | The 3D view of the same scene, loaded on first use. It shows and selects; editing happens in 2D |
| `vendor/` | three.js 0.180.0 and its OrbitControls (MIT, `three-LICENSE.txt`). The only edit is OrbitControls' import path |
| `../tests/e2e/wiring.smoke.js` | Rule checks and the acceptance tests in a browser |

## Where sizes and pin orders come from

| Part | Size | Source | Still unverified |
|---|---|---|---|
| Raspberry Pi 3B | 85 × 56 mm | Raspberry Pi mechanical drawing RPI-3B-V1_2 | Which edge faces the robot's front |
| Fusion HAT+ | 88.5 × 56 mm, about ±0.5 | Scaled from SunFounder's pinout drawing by its 58 mm hole spacing. The same scale gives 49 mm vertical spacing and a 2.54 mm header pitch, matching the Pi | Exact length, BAT socket polarity, motor pin polarity |
| TT motors | 70 × 22 × 18 mm, drawn from above | Adafruit 3777 | Motor brand, wheel size, lead position |
| IR receivers | not measured | Placeholder outline. Pin order GND/VCC/OUT is from the build spec | Size, pin order, module name |
| HX-53 | not measured | Placeholder outline. Pin names only are documented | Size, pin order |
| HW-201 | 32 × 14 mm, VCC/GND/OUT | SunFounder's page and photo for the same module | |
| ESP32-S3 | not measured, drawn 25.4 × 68.7 mm | Espressif's DevKitC-1 KiCad footprint as a stand-in. Edge order 13, 14, 5V, GND | Board size, row spacing, IN-OUT jumper |
| C920 | 94 × 71 mm, 43.3 mm tall | Logitech | Body and clip split, cable exit |
| Battery | 37 × 67 mm estimate | Two 18650 cells. Plug order GND/middle/VCC from SunFounder's photo | Size and lead order |
| Micro servos | 32.2 × 11.8 mm | SG90-class datasheets | Servo model |
| USB-C charger | not measured | Placeholder outline | |

Typing a measured size into a part marks it "measured by you".

## Heights

Each part has `zMm`, its underside above the floor, and `thickMm`, each with its own source. For a board stacked on the Pi, `zMm` is the gap above the Pi.

| Height | Source |
|---|---|
| Pi connectors: USB 16, Ethernet 13.5, header 8.5, HDMI 6.5 mm above the board | Raspberry Pi mechanical drawing |
| C920 43.3 mm, TT gearbox 22 mm, SG90 body 26 mm | Logitech, Adafruit, servo datasheets |
| Pi to HAT gap, 17 mm | Guess. It must be at least 16 mm, because the HAT reaches over the Pi's USB ports |
| How high every part sits, all other thicknesses, HAT sockets, plug heights | Guess or estimate |

Guessed heights have dashed orange outlines in 3D and say "guess, measure me" in the Sizes tab. Typing a value marks it "measured by you". The wire length check counts height only when both ends' heights are known.

## Saving

The scene saves to `localStorage` (`vesper-wiring-scene`) after each edit. When the page runs as a claude.ai artifact it also keeps one copy in the artifact's database, so devices match; if two devices changed it separately, the page asks which to keep. Pan, zoom and the 3D camera stay per device.

Scene files carry `schema: 3`. Older files still load: versions 1 and 2 get starting heights, and version 1 also gets its Pi/HAT stack unlocked, so it can be dragged. A file from a newer version, or one with broken references, is refused with the reason. One difference from the original type: `override` became a list, `overrides`, because one wire can have several kept warnings. Files with a single `override` still import.

This repo is public, so the dock's IP address is left out of the default scene. Add it to the ESP32's notes in the app, or set `window.VESPER_DOCK_IP` before `app.js` loads.

## Limits

- The 3D view is for looking and selecting. The chassis is not modelled, and part shapes are simplified.
- Clearance is only stated for parts that overlap in the flat view, and it leaves out connectors and plugs.
- Wire length has no slack. In 3D a wire follows its flat route and eases from one height to the other.
- The rules check connections. They do not simulate current or voltage.
- Parts added with custom pins are only checked by the general rules (direction, voltage, kind).
