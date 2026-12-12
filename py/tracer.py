"""GOAT Mode trace engine (runs in a subprocess, one run per call).

Reads JSON from stdin: {"code": str, "data": {name: value}}
Writes JSON to stdout: {"steps": [...], "stdout": str, "error": {...} | null}

Each step is one executed line of the problem's own code:
  {"line": n, "iteration": int | "after" | 0,
   "before": {var: repr}, "after": {var: repr},
   "stdout": printed-so-far, "error": {"type", "message"} | null,
   "scope": {"fn": function name | "<module>", "locals": [names from the local frame],
             "shadowed": {name: global repr}  (only when a local hides a global)}}
Snapshots come only from the step's own frame. A line that calls the problem's own code is two steps:
the call step ("calls": true, "resumed_at": index of the second step) ends as the call starts, with the
caller's state; the callee's lines follow; then a "resume": true step for the same line ends when that line
completes (before = the call step's after). A line whose callee raises out of it gets no resume step.

A run that reaches MAX_STEPS stops itself and returns the partial trace with
"stopped": "step_limit" and a StepLimit error, so a never-ending loop still has steps to show.
With TIME_LIMIT set (seconds; the Scratch Pad route only), a run still going after that long stops the same way at
its next step, with "stopped": "time_limit" and a TimeLimit error.
The caller's 2-second kill is only the backstop for code that stalls without stepping.
"""
import ast
import builtins
import io
import json
import os
import re
import sys
import time
from inspect import CO_OPTIMIZED

FILENAME = "<goat>"
MAX_STEPS = 2000  # a run that reaches this many steps stops itself and returns what it has
# Longest repr a snapshot keeps. Longer ones are cut and end in "…", so a huge structure can't blow up the
# payload. A cut repr no longer ends in ] / } / its quote, so the Scratch Pad's list/dict/string parsers
# (topItems, dictEntries, strChars) just see "not a list" for that step.
MAX_REPR = 2000
TIME_LIMIT = None  # seconds of wall clock a run may take before it stops itself at its next step; None = no limit
# Scratch Pad only (routes.py sets it to {} for one run, then back to None): show() reuses the repr of a value it has
# seen before when that value provably hasn't changed, so a big input (a 20 KB string, a 600-key dict) costs one repr
# per change instead of one per step. Keyed by id(); every entry keeps its object alive, so an id is never reused.
#   immutable  — a str / int / float / bool / bytes / None, or a tuple of those (nested): same object, same repr
#   dict, list — every key and value is such an immutable, and the same objects in the same order (checked by id)
# Anything holding a mutable item (a dict of lists) is repr'd every time, as before.
REPR_CACHE = None
REPR_CACHE_MIN = 200  # values with shorter reprs aren't worth caching
REPR_CACHE_MAX = 4000  # entries; past this the cache starts over
_SCALARS = (str, int, float, bool, bytes, type(None), complex)


class StepLimit(BaseException):
    """Raised from the trace function at MAX_STEPS. BaseException, so user code's
    `except Exception` can't swallow it."""


class TimeLimit(StepLimit):
    """Raised from the trace function once TIME_LIMIT has passed; stops the run like StepLimit."""


class InputNotSupported(Exception):
    """Raised by input(): there is no keyboard to read from while the code runs."""


INPUT_MESSAGE = 'input() can\'t read typing here — put the value in a variable instead, e.g. name = "ana"'


def _input(prompt=""):
    """input() for user code: writes the prompt as Python would, then raises InputNotSupported."""
    sys.stdout.write(str(prompt))
    raise InputNotSupported(INPUT_MESSAGE)


# The app's own modules: everything next to this file (in the worker, all of /app) plus the worker's routes.
# User code can't import them, so it can't reach the grader with a plain `import engine`. This is a study tool,
# not a sandbox: what user code changes by other means is put back after each run (routes._isolate).
_HERE = os.path.dirname(os.path.abspath(__file__))
APP_MODULES = frozenset({"engine", "tracer", "routes", "stage_emitter", "stage_check"} | {
    n[:-3] if n.endswith(".py") else n for n in os.listdir(_HERE)
    if not n.startswith((".", "_")) and (n.endswith(".py") or os.path.isdir(os.path.join(_HERE, n)))})
_real_import = builtins.__import__


def _user_builtins():
    """A copy of the builtins module with input() replaced and a guarded __import__; the real builtins module
    is left alone. `import builtins` in user code gets this copy, so patching it changes only the user's run."""
    mod = type(builtins)("builtins")
    mod.__dict__.update(builtins.__dict__)
    mod.input = _input

    def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
        if level == 0:
            top = name.partition(".")[0]
            if top in APP_MODULES:
                raise ModuleNotFoundError(f"No module named {top!r}", name=top)
            if name == "builtins":
                return mod
        return _real_import(name, globals, locals, fromlist, level)

    mod.__import__ = guarded_import
    return mod


class _Discard:
    """A stdout that drops everything: reprs that print must not add to the program's output."""
    def write(self, text):
        return len(text)

    def flush(self):
        pass


_DISCARD = _Discard()


_ADDRESS = re.compile(r" at 0x[0-9a-fA-F]+(?=>$)")


def _frozen(v, depth=0):
    """True for a value whose repr can only change if the object itself is replaced."""
    t = type(v)
    if t in _SCALARS:
        return True
    return t is tuple and depth < 4 and all(_frozen(x, depth + 1) for x in v)


def _ids(value):
    """The identity snapshot of a dict's or list's items (the objects themselves are kept by the cache entry)."""
    if type(value) is dict:
        return (tuple(map(id, value.keys())), tuple(map(id, value.values())))
    return tuple(map(id, value))


def _cache_get(cache, value):
    entry = cache.get(id(value))
    if entry is None or entry[0] is not value:
        return None
    if entry[1] is None or _ids(value) == entry[1]:
        return entry[2]
    return None


def _cache_put(cache, value, text):
    if len(text) < REPR_CACHE_MIN:
        return
    t = type(value)
    if _frozen(value):
        ids = None
    elif t is dict and all(type(k) in _SCALARS or _frozen(k) for k in value) and all(_frozen(v) for v in value.values()):
        ids = _ids(value)
    elif t is list and all(_frozen(v) for v in value):
        ids = _ids(value)
    else:
        return
    if len(cache) >= REPR_CACHE_MAX:
        cache.clear()
    # keep the items alive too, so the ids in the snapshot can't be reused by new objects
    keep = (list(value.items()) if t is dict else list(value)) if ids is not None else None
    cache[id(value)] = (value, ids, text, keep)


def show(value):
    """repr(value), minus the memory address an angle-bracket object repr carries (Task 129):
    `<function is_bad at 0x10a9c4dc0>` -> `<function is_bad>`. Addresses change every run and mean
    nothing to the learner. String reprs are quoted, so they never start with '<' and stay as they are.

    Never raises: a repr that fails gives `<unprintable TypeName>`. Anything the repr prints is dropped,
    and the result is cut to MAX_REPR characters. With REPR_CACHE on (Scratch Pad), an unchanged value's repr is reused."""
    cache = REPR_CACHE
    if cache is not None:
        hit = _cache_get(cache, value)
        if hit is not None:
            return hit
    saved = sys.stdout
    sys.stdout = _DISCARD
    try:
        text = repr(value)
    except Exception:
        return f"<unprintable {type(value).__name__}>"
    finally:
        sys.stdout = saved
    if text.startswith("<") and text.endswith(">"):
        text = _ADDRESS.sub("", text)
    if len(text) > MAX_REPR:
        text = text[:MAX_REPR] + "…"
    if cache is not None:
        _cache_put(cache, value, text)
    return text


def _message(exc):
    """str(exc) for an error report; never raises (a user exception's __str__ can) and prints nothing."""
    saved = sys.stdout
    sys.stdout = _DISCARD
    try:
        return str(exc)
    except Exception:
        return f"<unprintable {type(exc).__name__}>"
    finally:
        sys.stdout = saved


def _scoped(frame):
    """(merged vars, scope) for a frame. Locals win over globals of the same name in the merged dict;
    scope = {"fn": function name or "<module>", "locals": [names from the local frame]}, plus
    "shadowed": {name: global repr} only when a local hides a global."""
    out = {}
    for name, value in list(frame.f_globals.items()):
        if not isinstance(name, str) or name.startswith("__") or callable(value) or type(value).__name__ == "module":
            continue
        out[name] = show(value)
    scope = {"fn": frame.f_code.co_name, "locals": []}
    if frame.f_locals is not frame.f_globals:
        shadowed = {}
        for name, value in list(frame.f_locals.items()):
            if isinstance(name, str) and not name.startswith("__"):
                if name in out:
                    shadowed[name] = out[name]
                out[name] = show(value)
                scope["locals"].append(name)
        if shadowed:
            scope["shadowed"] = shadowed
    return out, scope


def snapshot(frame):
    return _scoped(frame)[0]


def _depth(frame):
    """How many of the problem's own frames sit above this one (0 = module level)."""
    d, f = 0, frame.f_back
    while f is not None:
        if f.f_code.co_filename == FILENAME:
            d += 1
        f = f.f_back
    return d


def top_loops(tree):
    """The first loop (breadth-first) and its sibling loops in the same block, in line order.

    Each one gets its own iteration counter. Loops nested inside a loop body are not listed:
    their lines sit inside the outer loop's body range and follow the outer loop's count.
    """
    first = None
    for node in ast.walk(tree):
        if isinstance(node, (ast.For, ast.While)):
            first = node
            break
    if first is None:
        return []
    siblings = [first]
    for node in ast.walk(tree):
        for field in ("body", "orelse", "finalbody"):
            block = getattr(node, field, None)
            if isinstance(block, list) and first in block:
                siblings = [n for n in block if isinstance(n, (ast.For, ast.While))]
    return [(n.lineno, n.body[0].lineno, n.end_lineno) for n in sorted(siblings, key=lambda n: n.lineno)]


def _next_line(steps, i, depth):
    """The line of the next step after steps[i] in the same frame or a shallower one: deeper steps (a
    function the line calls) and steps[i]'s own resume step are skipped. None at the end."""
    for s in steps[i + 1:]:
        d = s.get("_depth", 0)
        if d > depth or (d == depth and s.get("resume") and s.get("_call") is steps[i]):
            continue
        return s["line"]
    return None


def label_iterations(steps, loops):
    """Label each step with the loop iteration it runs in: 0 before any loop, 1..N, "after".

    Every top-level loop keeps its own counter, so the second loop of a count-then-scan
    program is numbered 1, 2, … too. Steps at the loops' own call depth (or shallower) are
    labelled by which loop's header/body their line sits in. Steps in deeper frames — e.g. a
    function called from inside a loop body — inherit the current label, so add()'s lines
    during iteration 2 say 2, not "after". Whether a header step enters the body is read from the next
    step at its own depth or shallower, so `while check(i):` is judged by the line after check() returns.
    A resume step takes its call step's label.
    """
    if not loops:
        for s in steps:
            s["iteration"] = 0
        return
    counts = [0] * len(loops)
    seen_loop = False
    loop_depth = None   # call depth the loops run at, learned from the first header step
    current = 0         # the label right now, inherited by deeper frames
    for i, s in enumerate(steps):
        line = s["line"]
        depth = s.get("_depth", 0)
        if loop_depth is not None and depth > loop_depth:
            s["iteration"] = current
            continue
        if s.get("resume") and s.get("_call") is not None:
            s["iteration"] = s["_call"]["iteration"]  # the second half of its call step's line
            if loop_depth is not None and depth == loop_depth:
                current = s["iteration"]
            continue
        nxt = _next_line(steps, i, depth)
        header_of = next((k for k, (h, _, _) in enumerate(loops) if line == h), None)
        body_of = next((k for k, (h, b0, b1) in enumerate(loops) if b0 <= line <= b1), None)
        if header_of is not None:
            k = header_of
            _, body_start, body_end = loops[k]
            seen_loop = True
            if loop_depth is None:
                loop_depth = depth
            if nxt is not None and body_start <= nxt <= body_end:
                counts[k] += 1
                s["iteration"] = counts[k]
            elif s.get("error") and nxt is None:
                s["iteration"] = counts[k] + 1  # crashed while fetching the next item
            else:
                s["iteration"] = "after"
        elif body_of is not None:
            s["iteration"] = counts[body_of]
        else:
            s["iteration"] = "after" if seen_loop else 0
        if loop_depth is not None and depth == loop_depth:
            current = s["iteration"]


def run_one(req):
    """Trace one piece of code. Returns the result dict (never raises for user-code errors)."""
    code = req["code"]
    real_stdout = sys.stdout
    captured = io.StringIO()

    try:
        compiled = compile(code, FILENAME, "exec")
        tree = ast.parse(code)
    except SyntaxError as e:
        return {"steps": [], "stdout": "", "error": {
            "type": "SyntaxError", "message": e.msg, "line": e.lineno}}

    steps = []
    # Per frame: the step of the line it is running ("step"), or, once that line called into traced code,
    # the finished call step waiting for the line to complete ("call"), plus any error the line raised itself.
    pending = {}
    # skip_setup (Scratch Pad): lines of the module that run before the first call into one of the code's own
    # functions run at full speed and are not recorded (the parsing of a big input); recording starts with that
    # call and then covers everything, module lines included. "skipped" = [first, last] module line skipped.
    state = {"recording": True, "started": not req.get("skip_setup"), "skipped": set(), "start_line": None}
    deadline = time.monotonic() + TIME_LIMIT if TIME_LIMIT else None

    def room():
        """Stop the run at MAX_STEPS (or past the deadline). Called before a step is built, so _depth runs once
        per kept step."""
        if len(steps) >= MAX_STEPS:
            state["recording"] = False
            raise StepLimit()
        if deadline is not None and time.monotonic() > deadline:
            state["recording"] = False
            raise TimeLimit()

    def close(frame, step):
        step["after"], step["scope"] = _scoped(frame)
        step["stdout"] = captured.getvalue()

    def finish(frame):
        """The line `frame` was running has completed: close its step, or add the call step's resume step."""
        p = pending.pop(frame, None)
        if p is None:
            return
        if "step" in p:
            close(frame, p["step"])
            return
        call = p["call"]
        room()
        step = {"line": call["line"], "resume": True, "before": dict(call["after"]),
                "error": p.get("error"), "_depth": _depth(frame), "_call": call}
        close(frame, step)
        steps.append(step)
        call["resumed_at"] = len(steps) - 1

    def called_from(frame):
        """The nearest traced frame below a new call, or None."""
        f = frame.f_back
        while f is not None and f.f_code.co_filename != FILENAME:
            f = f.f_back
        return f

    def local_trace(frame, event, arg):
        if not state["recording"]:
            return None
        if not state["started"]:
            if event == "line":
                state["skipped"].add(frame.f_lineno)
            return local_trace
        if event == "line":
            finish(frame)
            room()
            before, scope = _scoped(frame)
            step = {"line": frame.f_lineno, "before": before, "scope": scope, "error": None, "_depth": _depth(frame)}
            steps.append(step)
            pending[frame] = {"step": step}
        elif event == "exception":
            exc_type, exc_value, tb = arg
            err = {"type": exc_type.__name__, "message": _message(exc_value)}
            p = pending.get(frame)
            if p is None:
                pass
            elif "step" in p:
                p["step"]["error"] = err
            else:
                # the line's call returned (or raised); did this line raise, or did traced code it called?
                deeper, t = False, tb.tb_next if tb is not None else None
                while t is not None:
                    if t.tb_frame.f_code.co_filename == FILENAME:
                        deeper = True
                    t = t.tb_next
                p["error"] = err
                p["from_callee"] = deeper
        elif event == "return":
            p = pending.get(frame)
            if p is not None and "call" in p and p.get("from_callee"):
                # unwinding with an error from the callee: the line never completed, the error stays where it was raised
                pending.pop(frame)
            else:
                finish(frame)
        return local_trace

    def global_trace(frame, event, arg):
        if frame.f_code.co_filename != FILENAME:
            return None
        if not state["started"]:
            code = frame.f_code
            if code.co_flags & CO_OPTIMIZED and not code.co_name.startswith("<"):   # a def'd function (not a lambda,
                state["started"] = True                                              # comprehension or class body)
                caller = frame.f_back
                state["start_line"] = caller.f_lineno if caller is not None and caller.f_code.co_filename == FILENAME else None
            else:
                return local_trace
        if state["recording"]:
            caller = called_from(frame)
            p = pending.get(caller) if caller is not None else None
            if p is not None and "step" in p:
                # the caller's line calls into traced code: its step ends here, with the caller's own state
                step = p["step"]
                close(caller, step)
                step["calls"] = True
                pending[caller] = {"call": step}
        return local_trace

    env = {"__name__": "__main__", "__builtins__": _user_builtins()}
    env.update(req.get("data") or {})
    error = None
    sys.stdout = captured
    sys.settrace(global_trace)
    try:
        exec(compiled, env)
    except TimeLimit:
        error = {"type": "TimeLimit",
                 "message": f"Stopped after {TIME_LIMIT:g} seconds at step {len(steps)}.",
                 "line": steps[-1]["line"] if steps else None}
    except StepLimit:
        error = {"type": "StepLimit",
                 "message": f"Stopped after {MAX_STEPS} steps — the loop never ended.",
                 "line": steps[-1]["line"] if steps else None}
    except Exception as e:  # the user's code raised; that's data, not a crash
        tb = e.__traceback__
        line = None
        while tb is not None:
            if tb.tb_frame.f_code.co_filename == FILENAME:
                line = tb.tb_lineno
            tb = tb.tb_next
        error = {"type": type(e).__name__, "message": _message(e), "line": line}
    finally:
        sys.settrace(None)
        sys.stdout = real_stdout

    # an exception (or the step limit) can leave steps unfinished; a line still waiting on its call never completed
    for p in pending.values():
        if "step" in p:
            step = p["step"]
            step["after"] = dict(step["before"])
            step["stdout"] = captured.getvalue()
            if error and step is (steps[-1] if steps else None) and not step["error"]:
                step["error"] = {"type": error["type"], "message": error["message"]}
    pending.clear()
    # only the step that actually raised keeps the error (handled exceptions clear)
    if error is None:
        for s in steps:
            s["error"] = None
    else:
        for s in steps[:-1]:
            s["error"] = None

    if error and error["type"] in ("StepLimit", "TimeLimit") and steps:
        steps[-1]["error"] = {"type": error["type"], "message": error["message"]}

    label_iterations(steps, top_loops(tree))
    for s in steps:
        s.pop("_depth", None)
        s.pop("_call", None)
    return {"steps": steps, "stdout": captured.getvalue(), "error": error,
            "truncated": not state["recording"],
            **_skipped(req, state),
            "stopped": {"StepLimit": "step_limit", "TimeLimit": "time_limit"}.get(error["type"]) if error else None}


def _skipped(req, state):
    """skip_setup's report: the first and last module line that ran unrecorded (the line making the first call is
    the start of the recording, not setup)."""
    lines = state["skipped"] - {state["start_line"]} if req.get("skip_setup") else set()
    return {"skipped_setup": {"lines": [min(lines), max(lines)]}} if lines else {}


def main():
    if "--serve" in sys.argv:
        # batch mode (used by the harness): one JSON request per line in, one JSON result per line out.
        # The parent enforces the 2s limit per request and replaces this process if one runs over.
        out = sys.stdout
        out.write('{"ready": true}\n'); out.flush()
        for line in sys.stdin:
            if not line.strip():
                continue
            result = run_one(json.loads(line))
            sys.stdout = out
            out.write(json.dumps(result) + "\n"); out.flush()
        return
    json.dump(run_one(json.loads(sys.stdin.read())), sys.stdout)


if __name__ == "__main__":
    main()
