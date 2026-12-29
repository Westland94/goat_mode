# Vesper wiring workbench

A to-scale wiring bench for the Vesper robot and its dock. Open `/wiring/` on the site, or open `wiring/index.html` from disk. There is no build step.

| File | What it holds |
|---|---|
| `parts.js` | Every part: size, where the size came from, pins in mm, drawing, and the default Vesper scene |
| `model.js` | Geometry, wire routes, the wiring rules (`validate`), and import checks (`parseScene`). No DOM |
| `app.js` | Canvas, side panel, popups, saving, export |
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

## Saving

The scene saves to `localStorage` (`vesper-wiring-scene`) after each edit. When the page runs as a claude.ai artifact it also keeps one copy in the artifact's database, so devices match; if two devices changed it separately, the page asks which to keep. Pan and zoom stay per device.

Scene files carry `schema: 2`. Version 1 files still load; the only change is that the Pi/HAT stack is unlocked, so it can be dragged. A file from a newer version, or one with broken references, is refused with the reason. One difference from the original type: `override` became a list, `overrides`, because one wire can have several kept warnings. Files with a single `override` still import.

This repo is public, so the dock's IP address is left out of the default scene. Add it to the ESP32's notes in the app, or set `window.VESPER_DOCK_IP` before `app.js` loads.

## Limits

- Flat, top-down view. Heights are not modelled, so clearance above the HAT is not checked.
- Wire length is the drawn route, without slack or height changes.
- The rules check connections. They do not simulate current or voltage.
- Parts added with custom pins are only checked by the general rules (direction, voltage, kind).
