# GOAT Mode: the static (GitHub Pages) build

GOAT Mode as a static site.
- **No server:** Python runs in the browser (Pyodide in a Web Worker).
- **Pyodide is loaded from jsDelivr, pinned at 314.0.8** (`https://cdn.jsdelivr.net/npm/pyodide@314.0.8/`, in `worker/goat-worker.mjs`). It is not vendored in this repo.

## Source of truth
This repo is edited directly. Any sync of `app/` from another repo is not part of this build: nothing here is generated, and there is no sync step.

## What ships
**Top-level files:**

| Path | What it is |
|---|---|
| `index.html` | The app page (lessons + arena). Loads `style.css`, Montserrat from Google Fonts, `shim/goat-shim.mjs`, `editor-keys.js`, then `app.js` |
| `app.js` | The app |
| `scratch.html` | The Scratch Pad page. Loads `style.css`, Montserrat from Google Fonts, then `editor-keys.js` and `scratch.js` (both deferred, in that order); the shim is imported on first use |
| `scratch.js` | The Scratch Pad's script. "Show as" Auto (the default) works out from the code and the run what to draw — a dict of lists the code loops over or looks up by key is a graph, else the first list or string — and reads whatever is pasted in the optional input box; List, String, Dict, Graph, Text (a multi-line puzzle input, pasted or loaded from a file, up to 200,000 characters) pin a type. After a run, "Draw as a graph" draws any dict whose values mention its own keys as a dependency graph that follows your recursion |
| `editor-keys.js` | Python-friendly keys for the code editors (Tab, Enter, Backspace indent; undoable; Esc then Tab leaves), used by `index.html` and `scratch.html` |
| `stage.html` | The stage page: a problem's kit scene (Rive), or "watch your run" replays drawn in SVG |
| `style.css` | Styles (used by `index.html` and `scratch.html`) |

**Folders:**

| Path | What it is |
|---|---|
| `wiring/` | A separate app that shares this site: the Vesper robot wiring workbench. Plain scripts, no Pyodide. See `wiring/README.md` |
| `shim/goat-shim.mjs` | `window.goatShim`: routes the app's `/api/*` calls to the worker. Owns the per-call clock (2 s per trace the call may run: a backstop, see below), the progress store and the date pin |
| `worker/goat-worker.mjs`, `worker/routes.py` | The Web Worker: boots Pyodide, writes `py/` and `problems/` into `/app`, and answers the routes |
| `py/` | `engine.py` (problems, judging, checkpoints, scheduling), `tracer.py` (the line tracer), `stage_emitter.py`, `stage_check.py` |
| `problems/` | The 179 problem files `NNN-<slug>.json`, plus `index.json` (the list of filenames the worker fetches) |

**Loaded from elsewhere:** Pyodide 314.0.8 (jsDelivr), Montserrat (Google Fonts), and on `stage.html` the Rive runtime `@rive-app/canvas@2.55.1` (jsDelivr).

**Not in this build:** the stage's kit scenes (`stage/kit-*.riv`). `stage.html?p=<id>` says the scene isn't part of this build instead of drawing it (and says the player couldn't load if the Rive runtime can't be fetched). Replays (`stage.html?...&replay=...`) need neither.

**Dev only (not part of the site):** `tests/`, `pytest.ini`, `.github/`.

## Run it locally
Any static file server works if it serves `.mjs` as `text/javascript` and `.json` as `application/json`. Python's built-in server does (checked with Python 3.13):

```
python3 -m http.server 8000
```

Then open `http://127.0.0.1:8000/` (or `/scratch.html`). The first load takes a few seconds while Pyodide boots from jsDelivr; every call after that is fast. Opening the files as `file://` does not work (module workers need HTTP).

## Time limits
- **Lesson routes** (checks, evaluate, trace, ...): every trace stops itself after `LESSON_TIME_LIMIT` (1.5 s, `worker/routes.py`) and becomes the usual Timeout result for that trace only, so one slow check doesn't fail the others.
- **Scratch Pad** (`/api/scratch-trace`): a run stops after 1.5 s per 1,000 steps asked (so 1.5 s for a normal Run, 10 s for "Run with 10,000 steps") and keeps the steps it has. The shim's clock for it is that budget + 2 s.
- **Big inputs on the Scratch Pad:** with the Text type (or text pasted in Auto), the lines before the first call into your own functions (reading the input) run unrecorded unless "Record setup too" is ticked. Scratch snapshots keep values up to 250,000 characters (lessons: 2,000), reuse the repr of a value that hasn't changed, and travel as one table of distinct strings that the shim unpacks.
- **The shim's clock** is the backstop for code that never reaches its next step: 2 s × the number of traces the call may run (one per check, 10 when the request doesn't say). Past it, the worker is replaced and the call gets the Timeout result.

## Where progress lives
- **Progress (items, attempts, intros seen) lives in the browser's `localStorage`** under `goat-progress`. It's per browser and per site origin, and it isn't synced anywhere.
- **Only the most recent 300 attempts are kept;** every item (each problem's schedule) is kept.
- **If saving fails** (storage full or blocked), a banner says so; progress is kept in memory until the tab closes.
- **Clearing site data wipes it.** A different browser or device starts fresh.
- **There's no two-tab guard** (the last save wins).
- **To pin "today" for testing:** add `?today=YYYY-MM-DD` to the URL, or set `localStorage["goat-today"]`.

## Tests
- **Python (`tests/`, pytest):** `python3 -m pytest tests -q`. Loads `py/` the way the worker does (in-process tracer, the repo's `problems/`).
  - `test_content.py`: every problem's `fix.recommended` passes its checks and its `draft_code` fails one; no load errors.
  - `test_checkpoint_baseline.py`: every lesson checkpoint's answer matches `tests/fixtures/checkpoint_baseline.json`. After an intended change, regenerate it with `python3 -B tests/tools/make_checkpoint_baseline.py` and commit the diff.
  - `test_known_bugs.py`: known bugs as `xfail(strict=True)` tests. A fix makes its test pass; remove the marker in the same change.
  - `test_load_cache.py`: only `NNN-*.json` files are problems; `engine.load_all` is cached until a file changes.
  - `test_lesson_time_limit.py`: the per-trace time limit on lesson routes. `test_progress_cap.py`: the 300-attempt cap.
  - `test_scratch_big_input.py`: skip_setup, the scratch repr cap and repr cache, the packed stream, the scaled time budget, a full-size Day 7-shaped input.
  - The rest cover judging, the tracer, the Scratch Pad's limits and isolation of user code.
- **Browser (`tests/e2e/`, Node + Playwright, not run by pytest):** `cd tests/e2e && npm install && npx playwright install chromium`, then `npm run smoke` (all of them, in order) or one at a time:
  - `node scratch.smoke.js`: the Scratch Pad runs a set of programs.
  - `node input.smoke.js`: the input box keeps your code, list input parses like Python, int graph nodes.
  - `node isolation.smoke.js`: user code can't change the grader or later runs.
  - `node lessons.smoke.js`: LeetCode problems say how they're judged; a printed tuple matches an expected list.
  - `node devices.smoke.js`: the stage's Counter / defaultdict / OrderedDict cards, deques and tuples, grids, sets (`SHOTS=<dir>` saves screenshots).
  - `node graphdeps.smoke.js`: the Text input (multi-line puzzle text) (pasted or loaded from a file, full-size inputs) and "Draw as a graph": a picked dict drawn in layers, with zoom / pan / Follow for big graphs, following the recursion (waiting calls gray, base cases green, resolved values, cache hits) (`SHOTS=<dir>` saves screenshots).
  - `node traversal.smoke.js`: Graph mode over BFS, recursive DFS, stack DFS and BFS with (node, dist) tuples: walked edges only on calls, rejected neighbour checks shown as skipped, a popped-and-rejected node (`continue`) not counted as a visit.
  - `node autodetect.smoke.js`: Auto (the default): with no type picked, Run draws a dict of lists the code loops over or looks up by key as a graph (whatever it's called), else the first list or string, and says what it showed and why; the one optional input box reads edges, a dict of lists, values, a word, several lines or Python code, with a "Read as…" override (`SHOTS=<dir>` saves screenshots).
  - `node events.smoke.js`: a graph traversal steps by events (≈14 for BFS instead of 55 lines) with one plain-English caption above the map, in the code's own names; the "Step by: Events | Lines" toggle (graph runs only), the counter, Step / keys / scrubber / Play by events, switching modes keeping your place, the token travelling event to event (`SHOTS=<dir>` saves screenshots).
  - `node editor.smoke.js`: the code editors' Tab / Shift+Tab / Enter / Backspace, undo, Esc then Tab, Ctrl+Enter.
  - `node layout.smoke.js`: the Scratch Pad layout at 1280×720, 1440×900 and 390×844 (`SHOTS=<dir>` saves screenshots).
  - `node mechanics.smoke.js`: Scratch Pad run mechanics (boot status, Stop, Play speed, keyboard stepping, slow runs).
  - `node progress.smoke.js`: stored attempts are capped at 300; a failed save shows a dismissible banner.
  - `node pages.smoke.js`: `index.html`, `scratch.html` and `stage.html` load with no same-origin 404 and no page error.

  `harness.js` serves the repo from disk (no HTTP server) and maps the jsDelivr Pyodide URLs to a local Pyodide 314.0.8: `$PYODIDE_DIR` if set, else `tests/e2e/node_modules/pyodide` (from `npm install`). Other outside hosts (Google Fonts, the Rive runtime) are blocked.
- **CI:** `.github/workflows/ci.yml` runs pytest and every smoke on each push and pull request.
