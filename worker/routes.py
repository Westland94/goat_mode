"""Port P3 (Task 184): the 12 /api routes, ported from app/server.py's handlers (server.py:91-237) to a
pure function the Web Worker calls. engine.py / tracer.py / stage_emitter.py / stage_check.py are imported
UNCHANGED. The only adaptation: engine.run_trace is rebound to call tracer.run_one in-process (PORT-PLAN
D1/D2) — no subprocess; the in-process 2000-step limit stays. Each lesson trace stops itself after
LESSON_TIME_LIMIT seconds (at its next step); the shim's clock (D3, P4) is the backstop for a call that never steps.
Progress and today come in with each call (D7/D11) and changed progress goes back out — no file I/O.
/api/intro_seen never reaches here: the worker answers it in JS (PORT-PLAN §5, route 10)."""
import builtins
import copy
import datetime as dt
import json
import math
import sys

sys.path.insert(0, "/app")
import engine          # noqa: E402
import tracer          # noqa: E402
import stage_check     # noqa: E402
import stage_emitter   # noqa: E402


_FORCE_TIMEOUT = False  # Task 189: set only while answering the shim's __timeout route
SCRATCH_MAX_STEPS = 1000  # Scratch S6: the Scratch Pad's step cap (route /api/scratch-trace)
SCRATCH_TIME_LIMIT = 1.5  # seconds per 1,000 steps asked: a scratch run still going stops itself at its next step
SCRATCH_TIME_LIMIT_MAX = 10.0  # seconds: the most any scratch run gets (a 10,000-step run); the shim's kill is 2 s past it
SCRATCH_MAX_REPR = 250000  # a scratch snapshot keeps reprs this long (lessons keep tracer.MAX_REPR, 2,000), so a pasted
                           # puzzle input and the dict parsed from it stay whole for the stage
SCRATCH_MAX_STEPS_LIMIT = 10000  # the most a scratch run may ask for (body "max_steps", clamped to 1..this)
ATTEMPTS_KEEP = 300  # progress keeps the most recent attempts only (localStorage is small); items are all kept
LESSON_TIME_LIMIT = 1.5  # seconds per lesson trace (every route but scratch): a slow trace becomes _TIMEOUT_RESULT alone
USER_RECURSION_LIMIT = 1000  # user code gets Python's usual recursion headroom, counted from its module frame
TRACER_FRAMES = 5  # the tracer's own frames on top of the deepest user frame (measured), so the user keeps the full 1,000


def _index_users(code, structure):
    """Scratch S10: SCRATCHPAD-POINTERS.md Rule 1(c), static — every Name inside the subscript of `structure[...]`
    (an index or a slice bound), over the whole program. The same AST walk as fesp02/pointers.py index_users."""
    import ast
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name) and node.value.id == structure:
            names |= {n.id for n in ast.walk(node.slice) if isinstance(n, ast.Name)}
    return sorted(names)


STACK_KEEP = 60   # Scratch S13: frames kept per step (innermost first); the page shows 50 and folds the rest
_orig_depth = None


def _stack_recorder():
    """Scratch S13: record the call stack at every step of ONE scratch run, with no change to tracer.py.

    tracer.run_one makes each step as {"line", "before", ..., "_depth": _depth(frame)} — _depth is looked up on the
    module at call time, exactly once per step, with the frame the step runs in. Wrapping it for this run gives the
    frame chain at the moment each step starts: stacks[i] belongs to steps[i] (the innermost STACK_KEEP frames +
    the true depth). sys.setprofile (independent of the tracer's settrace) adds the RETURNS: a function returning
    after step i is filed under i, innermost first, with its return value (or as unwound by an error)."""
    global _orig_depth
    stacks, returns = [], {}
    _orig_depth = tracer._depth

    def frame_info(f):
        code = f.f_code
        args = code.co_varnames[:code.co_argcount + code.co_kwonlyargcount]
        shown = []
        for a in args:
            if a in f.f_locals:
                try:
                    shown.append([a, tracer.show(f.f_locals[a])[:40]])
                except Exception:
                    shown.append([a, "?"])
        return {"fn": code.co_name, "line": f.f_lineno, "args": shown}

    def wrapped(frame):
        chain, f = [], frame
        while f is not None:
            if f.f_code.co_filename == tracer.FILENAME:
                chain.append(f)
            f = f.f_back
        stacks.append({"depth": len(chain), "frames": [frame_info(x) for x in chain[:STACK_KEEP]]})
        return _orig_depth(frame)

    def prof(frame, event, arg):
        if event == "return" and frame.f_code.co_filename == tracer.FILENAME and frame.f_code.co_name != "<module>" and stacks:
            lst = returns.setdefault(len(stacks) - 1, [])
            if len(lst) < STACK_KEEP:
                lst.append({"fn": frame.f_code.co_name, "args": frame_info(frame)["args"], "value": tracer.show(arg)[:40]})

    tracer._depth = wrapped
    sys.setprofile(prof)
    return stacks, returns


def _stack_recorder_off():
    sys.setprofile(None)
    if _orig_depth is not None:
        tracer._depth = _orig_depth


def _scratch_cap(asked):
    """The step cap for one scratch run: SCRATCH_MAX_STEPS unless the body asks for another, clamped to 1..10,000."""
    if isinstance(asked, bool) or not isinstance(asked, (int, float)) or not math.isfinite(asked):
        return SCRATCH_MAX_STEPS
    return max(1, min(SCRATCH_MAX_STEPS_LIMIT, int(asked)))


def _walk_roles(code, structure):
    """Scratch S12, static: what the graph device needs besides _index_users.
    loop_users — For-loop target names whose iterable contains `structure[...]` (`for nxt in graph[node]`,
                 `for nxt in sorted(graph[node])`): the neighbour being considered.
    loop_lines — those same loops as {line, body, var}: the `for` line, its first body line and the target. A step
                 on `line` followed by a step on `body` (re)binds `var`: one neighbour check.
    entry_lines — the first body line of every function: a step there is a call ARRIVING at a node (a step
                 elsewhere that changes the current node is a return, i.e. backtracking, not a visit).
    continue_lines — every `continue` statement: reached right after a pop with nothing changed in between,
                 the popped node was rejected (`if node in seen: continue`), not visited."""
    import ast
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return {"loop_users": [], "loop_lines": [], "entry_lines": [], "continue_lines": []}
    loops, loop_lines, entries, conts = set(), [], set(), set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.For, ast.AsyncFor)) and isinstance(node.target, ast.Name):
            if any(isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name) and n.value.id == structure for n in ast.walk(node.iter)):
                loops.add(node.target.id)
                loop_lines.append({"line": node.lineno, "body": node.body[0].lineno, "var": node.target.id})
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.body:
            entries.add(node.body[0].lineno)
        elif isinstance(node, ast.Continue):
            conts.add(node.lineno)
    return {"loop_users": sorted(loops), "loop_lines": sorted(loop_lines, key=lambda x: x["line"]),
            "entry_lines": sorted(entries), "continue_lines": sorted(conts)}


def _frontier(code, users):
    """The graph device's frontier, static: a container X is the walk's queue / stack / heap when the code assigns a
    current-node variable (an index user, _index_users) from a pop of X — `node = X.popleft()` / `X.pop(0)` (queue),
    `X.pop()` (stack), `heapq.heappop(X)` (heap); a tuple target (`node, d = X.popleft()`) or `X.popleft()[0]` counts.
    Returns [{var, kind, pop_lines, push_lines}]; push_lines are the lines that append / appendleft / extend /
    insert into X or heappush onto it. Names never decide: only the shape of the code."""
    import ast
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return []
    users = set(users)

    def popped(v):   # an expression → (container, kind) when it is (an index into) a pop of a named container
        if isinstance(v, ast.Subscript):
            v = v.value
        if not isinstance(v, ast.Call):
            return None
        fn = v.func
        if isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name):
            if fn.attr == "popleft" and not v.args:
                return fn.value.id, "queue"
            if fn.attr == "pop" and not v.keywords:
                if not v.args:
                    return fn.value.id, "stack"
                a = v.args[0]
                if len(v.args) == 1 and isinstance(a, ast.Constant) and a.value == 0:
                    return fn.value.id, "queue"
                if len(v.args) == 1 and isinstance(a, ast.UnaryOp) and isinstance(a.op, ast.USub) \
                        and isinstance(a.operand, ast.Constant) and a.operand.value == 1:
                    return fn.value.id, "stack"
            if fn.attr == "heappop" and len(v.args) == 1 and isinstance(v.args[0], ast.Name):
                return v.args[0].id, "heap"
        if isinstance(fn, ast.Name) and fn.id == "heappop" and len(v.args) == 1 and isinstance(v.args[0], ast.Name):
            return v.args[0].id, "heap"
        return None

    found = {}
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign):
            continue
        p = popped(node.value)
        if not p:
            continue
        names = {n.id for t in node.targets for n in ast.walk(t) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
        if names & users:
            fr = found.setdefault(p[0], {"var": p[0], "kind": p[1], "pop_lines": set(), "push_lines": set()})
            fr["pop_lines"].add(node.lineno)
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        fn, x = node.func, None
        if isinstance(fn, ast.Attribute) and fn.attr in ("append", "appendleft", "extend", "extendleft", "insert") \
                and isinstance(fn.value, ast.Name):
            x = fn.value.id
        elif ((isinstance(fn, ast.Attribute) and fn.attr == "heappush") or (isinstance(fn, ast.Name) and fn.id == "heappush")) \
                and node.args and isinstance(node.args[0], ast.Name):
            x = node.args[0].id
        if x in found:
            found[x]["push_lines"].add(node.lineno)
    return [dict(fr, pop_lines=sorted(fr["pop_lines"]), push_lines=sorted(fr["push_lines"]))
            for fr in sorted(found.values(), key=lambda fr: min(fr["pop_lines"]))]


USAGE_EXAMPLE_CAP = 40


def _name_usage(code):
    """How the code reads each name, static: {name: {looped, subscripted, example}}.
    looped — loops (for statements and comprehensions) whose iterable holds `name[...]` (`for nxt in adj[node]`,
             `for nxt in sorted(adj[node])`); subscripted — `name[...]` whose key reads a variable (`adj[node]`, not
             `adj['A']`); example — the source of the first such loop iterable's `name[...]` (else the first such
             subscript), at most USAGE_EXAMPLE_CAP characters. The page picks which dict to draw as a graph from
             these counts and the values the trace shows, never from the names themselves."""
    import ast
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return {}
    out, loop_ex, sub_ex = {}, {}, {}

    def entry(name):
        return out.setdefault(name, {"looped": 0, "subscripted": 0, "example": None})

    def keep(store, name, node):
        at = (node.lineno, node.col_offset)
        if name not in store or at < store[name][0]:
            store[name] = (at, node)

    for node in ast.walk(tree):
        if isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
            seen = set()
            for sub in ast.walk(node.iter):
                if isinstance(sub, ast.Subscript) and isinstance(sub.value, ast.Name):
                    keep(loop_ex, sub.value.id, sub)
                    seen.add(sub.value.id)
            for name in seen:
                entry(name)["looped"] += 1
        elif isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name) \
                and any(isinstance(n, ast.Name) for n in ast.walk(node.slice)):
            entry(node.value.id)["subscripted"] += 1
            keep(sub_ex, node.value.id, node)
    for name, u in out.items():
        node = (loop_ex.get(name) or sub_ex.get(name) or (None, None))[1]
        text = " ".join((ast.get_source_segment(code, node) or "").split()) if node is not None else ""
        u["example"] = (text[:USAGE_EXAMPLE_CAP - 1] + "…" if len(text) > USAGE_EXAMPLE_CAP else text) or None
    return out


BRANCH_TEST_CAP = 60


def _branches(code):
    """The code's checks, static: every `if` / `elif` / `while` as {line, kind, test, names, body, orelse, handlers}.
    test — the condition's source text (whitespace runs collapsed, at most BRANCH_TEST_CAP characters);
    names — the Name nodes the condition reads; body / orelse — [first line, last line] (orelse null when there is
    none; an elif's own lines are its parent's orelse); handlers — [first, last] of each `except` block of a `try`
    around the check (a step landing there right after the test means the test raised). An elif is an If that is the
    sole orelse of another If and is written `elif`. The page reads which way each check went from the steps:
    the next step of the same frame inside `body` is True, anywhere else False."""
    import ast
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError):
        return []
    lines = code.splitlines()
    elifs = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.If) and len(node.orelse) == 1 and isinstance(node.orelse[0], ast.If):
            sub = node.orelse[0]
            text = lines[sub.lineno - 1] if sub.lineno <= len(lines) else ""
            if text[sub.col_offset:sub.col_offset + 4] == "elif":
                elifs.add(sub)
    handlers = {}   # check node → [[first, last], ...] of the except blocks around it
    for node in ast.walk(tree):
        if isinstance(node, (ast.Try, getattr(ast, "TryStar", ast.Try))) and node.handlers:
            spans = [[h.lineno, h.end_lineno] for h in node.handlers]
            for st in node.body:
                for sub in ast.walk(st):
                    if isinstance(sub, (ast.If, ast.While)):
                        handlers.setdefault(sub, []).extend(spans)
    def span(stmts):
        return [stmts[0].lineno, stmts[-1].end_lineno] if stmts else None

    out = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.If, ast.While)):
            continue
        test = " ".join((ast.get_source_segment(code, node.test) or "").split())
        if len(test) > BRANCH_TEST_CAP:
            test = test[:BRANCH_TEST_CAP - 1] + "…"
        out.append({"line": node.lineno, "kind": "while" if isinstance(node, ast.While) else "elif" if node in elifs else "if",
                    "test": test, "names": sorted({n.id for n in ast.walk(node.test) if isinstance(n, ast.Name)}),
                    "body": span(node.body), "orelse": span(node.orelse), "handlers": handlers.get(node, [])})
    return sorted(out, key=lambda b: b["line"])


def _scratch_time(cap):
    """The wall-clock budget of one scratch run: SCRATCH_TIME_LIMIT per 1,000 steps asked, at most SCRATCH_TIME_LIMIT_MAX."""
    return min(SCRATCH_TIME_LIMIT_MAX, SCRATCH_TIME_LIMIT * max(1.0, cap / 1000))


def _pack(result):
    """Scratch: every snapshot repr goes into one table (result["reprs"], each distinct string once) and the steps
    hold its index, so a big input that every step repeats is sent once. shim/goat-shim.mjs unpacks it."""
    table, index = [], {}

    def ix(v):
        i = index.get(v)
        if i is None:
            i = index[v] = len(table)
            table.append(v)
        return i
    for st in result.get("steps") or []:
        for key in ("before", "after"):
            d = st.get(key)
            if isinstance(d, dict):
                st[key] = {n: ix(v) for n, v in d.items()}
        sc = st.get("scope")
        if isinstance(sc, dict) and isinstance(sc.get("shadowed"), dict):
            sc["shadowed"] = {n: ix(v) for n, v in sc["shadowed"].items()}
    result["reprs"] = table
    result["packed"] = 1
    return result


def _defines_function(code):
    import ast
    try:
        return any(isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) for n in ast.walk(ast.parse(code)))
    except SyntaxError:
        return False


def _run_trace(code, data=None, session=None, skip_setup=False, pack=False):
    if _FORCE_TIMEOUT:  # the server's per-trace timeout result (engine.py:145-146, as TraceSession.run returns it)
        return json.loads(json.dumps(engine._TIMEOUT_RESULT))
    # what the server's subprocess path returns (engine.py:213-232), minus the process.
    # Task 188: the subprocess always ran on a serialized COPY of data, so user code that mutates its input
    # (nums.sort(), letters.reverse()) never touched the caller's dicts. In-process it would: the checks
    # route echoes c["input"] back and /api/choices traces two programs on the same data — so copy here.
    # The recursion limit counts every frame on the stack, the worker's own too. Set it relative to here, so the
    # user's module frame and its calls get Python's usual 1,000 wherever this runs from; put it back after,
    # also when the user's code changed it.
    # A lesson trace (the scratch route sets its own TIME_LIMIT first) gets LESSON_TIME_LIMIT of its own: past it,
    # this one trace is the server's Timeout result and the call goes on, so one slow check doesn't take the
    # whole call down with it at the shim's clock.
    req = {"code": code, "data": copy.deepcopy(data or {})}
    if skip_setup:
        req["skip_setup"] = True
    lesson = tracer.TIME_LIMIT is None
    if lesson:
        tracer.TIME_LIMIT = LESSON_TIME_LIMIT
    try:
        undo = _isolate()   # whatever the user's code changes in the app's modules or interpreter state is put back
        set_limit, saved_limit = sys.setrecursionlimit, sys.getrecursionlimit()
        sys.setrecursionlimit(_stack_depth() + 1 + USER_RECURSION_LIMIT + TRACER_FRAMES)   # +1: tracer.run_one's frame
        try:
            traced = tracer.run_one(req)
        finally:
            set_limit(saved_limit)   # first: a user limit of 50 would stop undo() itself
            undo()
    finally:
        if lesson:
            tracer.TIME_LIMIT = None
    if lesson and traced.get("stopped") == "time_limit":
        return json.loads(json.dumps(engine._TIMEOUT_RESULT))
    if pack:   # before the JSON round trip, so a repeated big repr is written once
        _pack(traced)
    result = json.loads(json.dumps(traced))
    result["timeout"] = False
    return result


def _protected_modules():
    """The modules _isolate snapshots besides builtins: the app's own (engine, tracer, stage_*, this one), sys,
    and the stdlib modules they hold as globals (json, re, copy, ...), which the grader uses after a run."""
    own = [engine, tracer, stage_check, stage_emitter, sys.modules[__name__]]
    mods = {id(m): m for m in own}
    for m in own:
        for v in list(vars(m).values()):
            if isinstance(v, type(sys)) and v is not builtins:
                mods.setdefault(id(v), v)
    return list(mods.values())


_PROTECTED = None   # filled on the first run, once this module's globals are all bound


def _isolate():
    """Snapshot what the user's code could change for later calls; returns undo(), which puts it all back.

    User code runs in this process (tracer.run_one), the app's modules a `sys.modules[...]` away. It can't
    import them (tracer's guarded __import__), but it could still reach them, or the real builtins, through sys.
    This is a self-study tool, not a security sandbox: the aim is that one run can't leak into the next or into
    the grader by ordinary Python, not to stop a determined attacker (who could still upset the run in progress).

    Put back: the __dict__ of builtins and of every _protected_modules() module (names rebound, added or
    deleted; shallow, objects aren't copied; an added submodule that sys.modules holds stays, as an import
    leaves it), the contents of sys.path / meta_path / path_hooks, the app's sys.modules entries, the trace and
    profile hooks and the int-to-str digit limit. The recursion limit is _run_trace's own job.

    Where the snapshot is taken matters. It is taken inside _run_trace, around tracer.run_one only: after this
    module rebound engine.run_trace at import, and after a route's own swaps for the run (the scratch route's
    tracer.MAX_STEPS, tracer._depth and setprofile; handle()'s _FORCE_TIMEOUT). undo() returns those to the
    route's values, and the route's own finally then puts the originals back, as before.

    undo() uses only names bound here, not module globals or builtins the user's code could have replaced,
    and it restores the real builtins first."""
    global _PROTECTED
    if _PROTECTED is None:
        _PROTECTED = _protected_modules()
    real = vars(builtins)
    real_saved = dict(real)
    dicts = [(vars(m), dict(vars(m)), m.__name__ + ".") for m in _PROTECTED]
    sys_mods = sys.modules
    app_mods = {n: sys_mods.get(n) for n in tracer.APP_MODULES}
    lists = [(lst, lst[:]) for lst in (sys.path, sys.meta_path, sys.path_hooks)]
    hooks = (sys.settrace, sys.gettrace(), sys.setprofile, sys.getprofile(),
             sys.set_int_max_str_digits, sys.get_int_max_str_digits())
    type_of, module_type = type, type(sys)

    def undo():
        # names: drop added ones (the key-set compare is the cheap usual case), then rebind all saved ones
        if real.keys() != real_saved.keys():
            for k in real.keys() - real_saved.keys():
                del real[k]
        real.update(real_saved)
        for d, saved, prefix in dicts:
            if d.keys() != saved.keys():
                for k in d.keys() - saved.keys():
                    v = d[k]
                    if not (type_of(v) is module_type and sys_mods.get(prefix + k) is v):
                        del d[k]
            d.update(saved)
        for lst, saved in lists:
            lst[:] = saved
        for n, m in app_mods.items():
            if m is None:
                sys_mods.pop(n, None)
            else:
                sys_mods[n] = m
        hooks[0](hooks[1])
        hooks[2](hooks[3])
        hooks[4](hooks[5])

    return undo


def _stack_depth():
    """Frames on the stack, counting the caller's own frame."""
    f, n = sys._getframe(1), 0
    while f is not None:
        n += 1
        f = f.f_back
    return n


engine.run_trace = _run_trace  # stage_emitter and run_checks look it up on the module at call time


def _default_progress(p):
    return p if isinstance(p, dict) else {"attempts": [], "items": {}}  # server.py load_progress default


def _last_attempts(prog):
    """{problem_id: (date, position)} of each problem's latest attempt: the home page's card order."""
    last = {}
    for pos, a in enumerate(prog.get("attempts", [])):
        if isinstance(a, dict) and a.get("problem_id"):
            last[a["problem_id"]] = (str(a.get("date") or ""), pos)
    return last


def _trim_attempts(prog):
    """Keep the last ATTEMPTS_KEEP attempts. Items whose attempts all fall off sort last on the home page, in
    their items order (a stable sort); reorder items newest first so that order is still the latest-attempt one."""
    attempts = prog.get("attempts")
    if not isinstance(attempts, list) or len(attempts) <= ATTEMPTS_KEEP:
        return
    items = prog.get("items")
    if isinstance(items, dict):
        last = _last_attempts(prog)
        order = sorted(items, key=lambda pid: last.get(pid, ("", -1)), reverse=True)
        prog["items"] = {pid: items[pid] for pid in order}
    prog["attempts"] = attempts[-ATTEMPTS_KEEP:]


def _home(prog, today):
    problems = engine.load_problems()
    due = engine.due_today(prog, today)
    cards = [dict(item, problem_id=pid, one_liner=problems[pid]["one_liner"])
             for pid, item in prog.get("items", {}).items() if pid in problems]
    last = _last_attempts(prog)
    cards.sort(key=lambda c: last.get(c["problem_id"], ("", -1)), reverse=True)
    return {"today": today.isoformat(), "due": due,
            "problems": [{"id": p["id"], "title": p["title"], "skill": p["skill"],
                          "section": p.get("section", "house"), "lc": p.get("lc")} for p in problems.values()],
            "items": cards, "intro_seen": prog.get("intro_seen", [])}


def _post(route, body, prog, today):
    if route == "/api/evaluate":
        p = engine.get_problem(body["problem_id"])
        cps = body.get("checkpoints") or [c for c in p["checkpoints"] if c["phase"] == body["phase"]]
        t = _run_trace(body["code"], body["data"])
        preds = body.get("predictions", {})
        return 200, {"trace": t, "results": [engine.evaluate_checkpoint(cp, t, preds.get(cp["id"])) for cp in cps]}, None
    if route == "/api/choices":
        p = engine.get_problem(body["problem_id"])
        phase = body["phase"]
        cps = body.get("checkpoints") or (
            [p["follow_up"]["checkpoint"]] if phase == "follow_up" else [c for c in p["checkpoints"] if c["phase"] == phase])
        other_code = p["fix"]["recommended"] if phase == "draft" else p["draft_code"]
        own, other = _run_trace(body["code"], body["data"]), _run_trace(other_code, body["data"])
        choices, missing = {}, []
        for cp in cps:
            if cp.get("kind") != "value":
                continue
            ch = engine.choice_options(p, cp, own, other)
            if ch is None:
                missing.append(cp["id"])
            else:
                choices[cp["id"]] = ch["options"]
        return 200, {"choices": choices, "missing": missing}, None
    if route == "/api/plan-options":
        p = engine.get_problem(body["problem_id"])
        return 200, {"options": engine.plan_options(p, list(engine.load_problems().values()))}, None
    if route == "/api/stage-stream":
        p = engine.get_problem(body["problem_id"])
        run = body.get("run") or "fix"
        try:
            events = stage_emitter.emit_stream_for_code(p, body["code"], body.get("data"), run)
        except ValueError as e:
            return 400, {"error": str(e)}, None
        graph = (p.get("stage") or {}).get("device") == "graph"
        return 200, {"contract": "stage-v2" if graph else "stage-v1", "streams": {run: events},
                     "stageable": stage_check.check_stream(events) is None and stage_check.stage_warning(events) is None,
                     "nodes": sum(1 for e in events if e["type"] == "node_add"), "events": len(events),
                     "positions": (p.get("stage") or {}).get("positions")}, None
    if route == "/api/complexity":
        race = engine.complexity_race(body["problem_id"], runner=_run_trace)
        race["sample_data"] = engine.COMPLEXITY_BUILDERS[body["problem_id"]](race["sizes"][-1])
        return 200, race, None
    if route == "/api/trace":
        return 200, _run_trace(body["code"], body.get("data")), None
    if route == "/api/scratch-trace":
        # Scratch S6: the same in-process tracer, at the Scratch Pad's tighter step cap (SCRATCHPAD-PLAN safety
        # rails: 1,000, not the lessons' 2,000). tracer.run_one reads MAX_STEPS at call time, so swap it for this
        # one run and always restore it — lesson routes keep 2,000. No second runner.
        # The page may ask for a longer run ("Run with 10,000 steps"): body max_steps, clamped to 1..10,000.
        # User code gets the usual recursion headroom (_run_trace), so a runaway recursion usually meets the step
        # cap first; the page reads the deep stack and says so.
        # A wall-clock budget too (tracer.TIME_LIMIT): slow-but-stepping code stops itself at 1.5 s and keeps its
        # steps ("stopped": "time_limit"), instead of meeting the shim's 2 s kill with nothing to show. Lesson
        # routes get LESSON_TIME_LIMIT per trace instead (_run_trace), and a slow trace is the server's Timeout.
        # Big inputs: the budget grows with the steps asked (_scratch_time), reprs may be SCRATCH_MAX_REPR long, an
        # unchanged value's repr is reused (tracer.REPR_CACHE), and with body "pack" the reprs travel as one table.
        # body "skip_setup": the module's lines before the first call into the code's own functions run unrecorded
        # (only when the code defines one); a run that then records nothing is traced again in full.
        saved = (tracer.MAX_STEPS, tracer.TIME_LIMIT, tracer.MAX_REPR, tracer.REPR_CACHE)
        tracer.MAX_STEPS = cap = _scratch_cap(body.get("max_steps"))
        tracer.TIME_LIMIT = limit = _scratch_time(cap)
        tracer.MAX_REPR = SCRATCH_MAX_REPR
        skip = bool(body.get("skip_setup")) and _defines_function(body["code"])
        try:
            for attempt in ((True, False) if skip else (False,)):
                tracer.REPR_CACHE = {}
                stacks, returns = _stack_recorder()   # S13: the call stack per step, without touching tracer.py
                try:
                    result = _run_trace(body["code"], body.get("data"), skip_setup=attempt, pack=bool(body.get("pack")))
                finally:
                    _stack_recorder_off()
                if result.get("steps") or result.get("timeout"):
                    break
        finally:
            tracer.MAX_STEPS, tracer.TIME_LIMIT, tracer.MAX_REPR, tracer.REPR_CACHE = saved
        result["time_limit_s"] = limit
        if result.get("stopped") == "step_limit":   # the fact, not a diagnosis: a long finite run stops here too
            fact = f"Stopped at the {cap:,}-step limit."
            for err in [result.get("error")] + [s.get("error") for s in result.get("steps") or []]:
                if err and err.get("type") == "StepLimit":
                    err["message"] = fact
        if len(stacks) == len(result.get("steps") or []):
            for st, step in zip(stacks, result["steps"]):
                if step.get("resume") and st["frames"]:
                    st["frames"][0]["line"] = step["line"]   # a resume step is recorded once its frame has moved on
            result["stacks"] = stacks
            result["returns"] = {str(k): v for k, v in returns.items()}
        result["branches"] = _branches(body["code"])   # every check's lines, for which way it went at each step
        result["usage"] = _name_usage(body["code"])   # which names are looked up / looped over by key (graph detection)
        if body.get("structure"):   # S10: Rule 1(c)'s static index users for the page's pointer inference
            result["index_users"] = _index_users(body["code"], body["structure"])
            result.update(_walk_roles(body["code"], body["structure"]))   # S12: graph walk roles
            result["frontier"] = _frontier(body["code"], result["index_users"])
        return 200, result, None
    if route == "/api/checks":
        p = engine.get_problem(body["problem_id"])
        return 200, engine.run_checks(body["code"], body.get("checks") or p["checks"],
                                      seq_lenient=p.get("section") == "leetcode"), None
    if route == "/api/verdict":
        return 200, {"verdict": engine.verdict_for(body)}, None
    if route == "/api/attempt":
        record, item = engine.record_attempt(prog, body, today)
        _trim_attempts(prog)
        return 200, {"record": record, "item": item}, prog
    return 404, {"error": "not found"}, None


def handle(req_json):
    """{route, method, body, progress, today} (JSON) -> {status, json, progress?} (JSON).

    Task 189: route "__timeout" carries the ORIGINAL {route, method, body} of a call the shim's 2 s clock
    (D3) cut off. It is answered by the normal handler with every trace returning _TIMEOUT_RESULT, so each
    route gets the server's own timed-out shape (evaluate: {trace, results: [... "never reached — ..."]};
    checks: {results: [... "stops with Timeout: ..."], all_pass: false}; trace: _TIMEOUT_RESULT itself)."""
    global _FORCE_TIMEOUT
    req = json.loads(req_json)
    if req.get("route") == "__timeout":
        inner = dict(req, **(req.get("body") or {}))
        _FORCE_TIMEOUT = True
        try:
            return handle(json.dumps(inner))
        finally:
            _FORCE_TIMEOUT = False
    route, method, body = req["route"], req.get("method", "GET"), req.get("body") or {}
    prog = _default_progress(req.get("progress"))
    today = dt.date.fromisoformat(req["today"])
    try:
        if method == "GET":
            if route == "/api/home":
                status, out, newp = 200, _home(prog, today), None
            elif route.startswith("/api/problem/"):
                status, out, newp = 200, engine.get_problem(route.rsplit("/", 1)[-1]), None
            else:
                status, out, newp = 404, {"error": "not found"}, None
        else:
            status, out, newp = _post(route, body, prog, today)
    except engine.ProblemError as e:
        status, out, newp = 404, {"error": str(e)}, None
    except Exception as e:  # the server's catch-all (server.py:150-151)
        status, out, newp = 500, {"error": f"{type(e).__name__}: {e}"}, None
    resp = {"status": status, "json": out}
    if newp is not None:
        resp["progress"] = newp
    return json.dumps(resp)
