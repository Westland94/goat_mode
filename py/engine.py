"""GOAT Mode engine: tracing, answer checking, verdicts and recheck scheduling.

Shared by server.py (and any later test harness). Pure Python stdlib.
"""
import ast
import copy
import datetime as dt
import json
import re
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TRACER = os.path.join(HERE, "tracer.py")
PROBLEMS_DIR = os.environ.get("GOAT_PROBLEMS", os.path.join(HERE, "problems"))
TIMEOUT_S = 2.0
LADDER_DAYS = [1, 3, 7]  # cold recheck intervals; a cold pass on the last step closes the item


# ---------------------------------------------------------------- problems

class ProblemError(Exception):
    """A problem that can't be served: not found, or its JSON is invalid."""


# PLAN §5 required fields. Dotted paths; "[]" means "for every item of this list".
REQUIRED = [
    "id", "skill", "title", "scenario", "data.name", "data.value", "model_restatement",
    "clarify", "clarify[].keywords", "clarify[].question", "clarify[].answer", "clarify_fallback",
    "blueprint", "draft_code",
    "checkpoints", "checkpoints[].id", "checkpoints[].phase", "checkpoints[].at",
    "checkpoints[].prompt", "checkpoints[].kind",
    "why_line", "fix.recommended", "fix.alternatives", "fix.hints",
    "checks", "checks[].input", "checks[].expected",
    "follow_up.prompt", "follow_up.data.name", "follow_up.data.value", "follow_up.checkpoint",
    "follow_up.recommended", "follow_up.fix_hint",
    "one_liner", "trace_watch",
]
_MISSING = object()


def _missing_paths(obj, path):
    """Return every concrete missing path for one dotted REQUIRED entry."""
    head, _, rest = path.partition(".")
    is_list = head.endswith("[]")
    key = head[:-2] if is_list else head
    if not isinstance(obj, dict) or obj.get(key, _MISSING) is _MISSING or obj.get(key) is None:
        return [key]
    val = obj[key]
    if is_list:
        if not isinstance(val, list):
            return [f"{key} (must be a list)"]
        out = []
        for i, item in enumerate(val):
            out += [f"{key}[{i}].{m}" for m in _missing_paths(item, rest)]
        return out
    if rest:
        return [f"{key}.{m}" for m in _missing_paths(val, rest)]
    return []


def validate_problem(p):
    """Return a list of human-readable problems with this problem's data (empty = valid)."""
    errors = []
    for path in REQUIRED:
        errors += [f"missing field '{m}'" for m in _missing_paths(p, path)]
    if "intro" not in p:
        errors.append("missing field 'intro'")
    elif not isinstance(p["intro"], dict):
        errors.append("missing field 'intro' (must be an object)")
    else:
        # Task 194 (FLOW-REWORK-R1 §3g): a blocks-flow problem's intro is { job } only — beatIntro is skipped on that
        # path, so intro.idea / intro.watch are optional there. Every other problem keeps the full intro.
        paths = ["job"] if p.get("flow") == "blocks" else ["job", "idea.rule", "idea.detail", "watch.code", "watch.data.name", "watch.data.value"]
        for path in paths:
            errors += [f"missing field 'intro.{m}'" for m in _missing_paths(p["intro"], path)]
    if "explain" in p:
        ex = p["explain"] if isinstance(p["explain"], dict) else {}
        for f in ("checkpoint", "rule", "bridge"):
            if not ex.get(f):
                errors.append(f"missing field 'explain.{f}' (explain is optional, but needs {f} if present)")
        if "fix" in ex:
            fx = ex["fix"] if isinstance(ex["fix"], dict) else {}
            for path in ["rule", "walk", "walk[].line", "walk[].gloss", "contrast.wrong", "contrast.right"]:
                errors += [f"missing field 'explain.fix.{m}'" for m in _missing_paths(fx, path)]
            n_lines = len(((p.get("fix") or {}).get("recommended") or "").split("\n"))
            for i, w in enumerate(fx.get("walk") or []):
                if isinstance(w, dict) and isinstance(w.get("line"), int) and not 1 <= w["line"] <= n_lines:
                    errors.append(f"explain.fix.walk[{i}].line {w['line']} is outside fix.recommended (1–{n_lines})")
        ids = [c.get("id") for c in p.get("checkpoints") or [] if isinstance(c, dict)]
        if ex.get("checkpoint") and ex["checkpoint"] not in ids:
            errors.append(f"explain.checkpoint '{ex['checkpoint']}' names no checkpoint (have: {', '.join(map(str, ids))})")
    for i, cp in enumerate(p.get("checkpoints") or []):
        if not isinstance(cp, dict):
            continue
        if cp.get("kind") == "value" and cp.get("at") != "end" and not cp.get("var"):
            errors.append(f"missing field 'checkpoints[{i}].var' (needed for a value checkpoint)")
        if cp.get("kind") == "outcome":
            for j, ch in enumerate(cp.get("choices") or [None]):
                if not isinstance(ch, dict) or "label" not in ch or "match" not in ch:
                    errors.append(f"missing field 'checkpoints[{i}].choices[{j}].label/match'")
    if "judging_note" in p and not (isinstance(p["judging_note"], str) and p["judging_note"].strip()):
        errors.append("judging_note must be a non-empty string (it's optional)")
    errors += validate_flow(p)
    return errors


FLOW_SECTIONS = ("dissect", "instinct", "blocks", "assembly")


def assemble_flow(p):
    """Task 193 (FLOW-REWORK-R1 §2): assembly.skeleton with slot {n} replaced by the tile of assembly.answer[n-1].
    Returns the assembled code, or None when an answer id names no block with a tile."""
    asm = p.get("assembly") or {}
    tiles = {b.get("id"): b.get("tile") for b in p.get("blocks") or [] if isinstance(b, dict)}
    code = asm.get("skeleton") or ""
    for n, bid in enumerate(asm.get("answer") or [], 1):
        if not tiles.get(bid):
            return None
        code = code.replace("{" + str(n) + "}", tiles[bid])
    return code


def validate_flow(p):
    """Task 193: the optional blocks flow (FLOW-REWORK-R1 §2, enforcement level 1 — the schema).
    A problem without `flow` and without any flow section is untouched (returns [])."""
    present = [s for s in FLOW_SECTIONS if s in p]
    if "flow" not in p:
        return [f"'{s}' is a flow section — it needs \"flow\": \"blocks\"" for s in present]
    errors = []
    if p["flow"] != "blocks":
        return [f"flow is {p['flow']!r} — the only flow is 'blocks'"]
    for s in FLOW_SECTIONS:
        if s not in p:
            errors.append(f"missing field '{s}' (required with flow: blocks)")
    if errors:
        return errors
    # dissect: 2–4 questions in the checkpoint shapes, plus the optional restate flag
    dq = (p["dissect"] or {}).get("questions") if isinstance(p["dissect"], dict) else None
    if not isinstance(dq, list) or not dq:
        errors.append("missing field 'dissect.questions'")
    else:
        for i, q in enumerate(dq):
            q = q if isinstance(q, dict) else {}
            kind = q.get("kind")
            if not q.get("id") or not q.get("prompt"):
                errors.append(f"missing field 'dissect.questions[{i}].id/prompt'")
            if kind == "outcome":
                ch = q.get("choices")
                if not isinstance(ch, list) or not ch or not all(isinstance(c, dict) and "label" in c for c in ch):
                    errors.append(f"missing field 'dissect.questions[{i}].choices[].label'")
                elif not isinstance(q.get("answer"), int) or not 0 <= q["answer"] < len(ch):
                    errors.append(f"dissect.questions[{i}].answer must index one of its choices")
            elif kind == "value":
                if "expected" not in q:
                    errors.append(f"missing field 'dissect.questions[{i}].expected'")
            elif kind == "by_hand":
                if q.get("expected_from") != "fix" and "expected" not in q:
                    errors.append(f"dissect.questions[{i}] (by_hand) needs expected_from: 'fix' or an expected value")
            else:
                errors.append(f"dissect.questions[{i}].kind is {kind!r} — must be outcome, value or by_hand")
    # instinct: a scaffold and an authored solution
    ins = p["instinct"] if isinstance(p["instinct"], dict) else {}
    for f in ("scaffold", "code"):
        if not isinstance(ins.get(f), str) or not ins.get(f):
            errors.append(f"missing field 'instinct.{f}'")
    # blocks: unique ids; each has a title, the one idea it teaches, its own code and 1+ checkpoints
    blocks = p["blocks"] if isinstance(p["blocks"], list) else []
    if not blocks:
        errors.append("missing field 'blocks' (at least one block)")
    seen_ids = set()
    for i, b in enumerate(blocks):
        b = b if isinstance(b, dict) else {}
        for f in ("id", "title", "teaches", "code"):
            if not b.get(f):
                errors.append(f"missing field 'blocks[{i}].{f}'")
        if b.get("id") in seen_ids:
            errors.append(f"duplicate block id '{b.get('id')}'")
        seen_ids.add(b.get("id"))
        cps = b.get("checkpoints")
        if not isinstance(cps, list) or not cps:
            errors.append(f"missing field 'blocks[{i}].checkpoints' (at least one)")
        else:
            for j, cp in enumerate(cps):
                cp = cp if isinstance(cp, dict) else {}
                if not cp.get("id") or "at" not in cp or cp.get("kind") not in ("value", "outcome"):
                    errors.append(f"blocks[{i}].checkpoints[{j}] needs id, at and kind (value|outcome)")
                elif cp.get("kind") == "value" and cp.get("at") != "end" and not cp.get("var"):
                    errors.append(f"missing field 'blocks[{i}].checkpoints[{j}].var' (needed for a value checkpoint)")
        if "data" in b and not (isinstance(b["data"], dict) and "name" in b["data"] and "value" in b["data"]):
            errors.append(f"blocks[{i}].data needs name and value")
        if "tile" in b and (not isinstance(b["tile"], str) or not b["tile"]):
            errors.append(f"blocks[{i}].tile must be non-empty text")
    # assembly: every answer id is a block WITH a tile; slots and answer agree; skeleton + tiles == fix.recommended
    asm = p["assembly"] if isinstance(p["assembly"], dict) else {}
    skel, answer = asm.get("skeleton"), asm.get("answer")
    if not isinstance(skel, str) or not skel:
        errors.append("missing field 'assembly.skeleton'")
    if not isinstance(answer, list) or not answer:
        errors.append("missing field 'assembly.answer'")
    if errors:
        return errors
    tiles = {b["id"]: b.get("tile") for b in blocks}
    for bid in answer:
        if bid not in tiles:
            errors.append(f"assembly.answer names '{bid}', which is not a block")
        elif not tiles[bid]:
            errors.append(f"assembly.answer names '{bid}', a block with no tile")
    slots = sorted(int(m) for m in re.findall(r"\{(\d+)\}", skel))
    if slots != list(range(1, len(answer) + 1)):
        errors.append(f"assembly.skeleton has slots {slots} but assembly.answer has {len(answer)} tiles")
    if errors:
        return errors
    fix = (p.get("fix") or {}).get("recommended") or ""
    built = assemble_flow(p)
    if built != fix:
        errors.append("assembly: skeleton + answer tiles does not equal fix.recommended exactly")
    # every line of the fix comes from the skeleton or a tile — no line of the solution comes from nowhere
    allowed = {ln for ln in skel.split("\n") if not re.fullmatch(r"\{\d+\}", ln)}
    for bid in answer:
        allowed |= set(tiles[bid].split("\n"))
    for n, ln in enumerate(fix.split("\n"), 1):
        if ln not in allowed:
            errors.append(f"fix.recommended line {n} ({ln.strip()!r}) is neither a skeleton line nor a tile")
    return errors


PROBLEM_FILE = re.compile(r"\d{3}-.*\.json\Z")  # NNN-<slug>.json; index.json and anything else is skipped
_load_cache = {"key": None, "value": None}


def load_all():
    """Load every problems/NNN-*.json. Returns (valid problems by id, {filename: [errors]}).

    Cached: the result is reused while every problem file keeps its name, mtime and size. Callers get the
    cached dicts themselves and must not change them; get_problem hands out a copy."""
    try:
        files = sorted(fn for fn in os.listdir(PROBLEMS_DIR) if PROBLEM_FILE.match(fn))
        key = (PROBLEMS_DIR, tuple((fn, st.st_mtime_ns, st.st_size)
                                   for fn in files for st in [os.stat(os.path.join(PROBLEMS_DIR, fn))]))
    except OSError as e:
        return {}, {"problems/": [str(e)]}
    if _load_cache["key"] == key:
        return _load_cache["value"]
    problems, errors = {}, {}
    for fn in files:
        try:
            with open(os.path.join(PROBLEMS_DIR, fn)) as f:
                p = json.load(f)
        except ValueError as e:
            errors[fn] = [f"not valid JSON: {e}"]
            continue
        if not isinstance(p, dict):
            errors[fn] = ["top level must be a JSON object"]
            continue
        errs = validate_problem(p)
        if not errs and p["id"] in problems:
            errs = [f"duplicate id '{p['id']}'"]
        if errs:
            errors[fn] = errs
        else:
            problems[p["id"]] = p
    _load_cache["key"], _load_cache["value"] = key, (problems, errors)
    return _load_cache["value"]


def load_problems():
    return load_all()[0]


def get_problem(pid):
    """The one way to fetch a problem (a copy: load_all's cache stays untouched). Raises ProblemError with a plain message."""
    problems, errors = load_all()
    if pid in problems:
        return copy.deepcopy(problems[pid])
    bad = [f"{fn}: {'; '.join(errs)}" for fn, errs in errors.items() if fn.startswith(f"{pid}-") or fn == f"{pid}.json"]
    if bad:
        raise ProblemError(f"Problem {pid} can't load — " + " | ".join(bad))
    raise ProblemError(f"Problem {pid} not found.")


# ---------------------------------------------------------------- tracing

_TIMEOUT_RESULT = {"steps": [], "stdout": "", "timeout": True, "error": {
    "type": "Timeout", "message": "Stopped after 2 seconds — probably a loop that never ends.", "line": None}}


class TraceSession:
    """One long-lived tracer process for many traces (the harness uses one per problem).

    Each request still gets its own 2-second limit, measured from when the request is sent
    to a worker that is already up — so a slow process start never counts against the code.
    A request that runs over gets a Timeout result, and the worker is replaced.
    """

    def __init__(self):
        self.proc = None

    def _start(self):
        import queue
        import threading
        self.proc = subprocess.Popen([sys.executable, "-I", TRACER, "--serve"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.lines = queue.Queue()
        proc, lines = self.proc, self.lines

        def pump():
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)  # process ended
        threading.Thread(target=pump, daemon=True).start()
        first = self.lines.get(timeout=30)  # wait for "ready": startup time is not the code's time
        if not first or "ready" not in first:
            raise RuntimeError("tracer worker failed to start")

    def run(self, code, data=None):
        import queue
        if self.proc is None or self.proc.poll() is not None:
            self._start()
        self.proc.stdin.write(json.dumps({"code": code, "data": data or {}}) + "\n")
        self.proc.stdin.flush()
        try:
            line = self.lines.get(timeout=TIMEOUT_S)
        except queue.Empty:
            self.close()
            return json.loads(json.dumps(_TIMEOUT_RESULT))
        if line is None:
            self.close()
            return {"steps": [], "stdout": "", "timeout": False,
                    "error": {"type": "EngineError", "message": "tracer worker exited", "line": None}}
        result = json.loads(line)
        result["timeout"] = False
        return result

    def close(self):
        if self.proc is not None:
            try:
                self.proc.kill()
                self.proc.wait(timeout=5)
            except Exception:
                pass
            self.proc = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def run_trace(code, data=None, session=None):
    """Run code with real CPython in a subprocess and return the line trace."""
    if session is not None:
        return session.run(code, data)
    payload = json.dumps({"code": code, "data": data or {}})
    try:
        proc = subprocess.run(
            [sys.executable, "-I", TRACER], input=payload,
            capture_output=True, text=True, timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        return json.loads(json.dumps(_TIMEOUT_RESULT))
    try:
        result = json.loads(proc.stdout)
    except ValueError:
        return {"steps": [], "stdout": "", "error": {
            "type": "EngineError", "message": (proc.stderr or "no output")[-500:], "line": None}}
    result["timeout"] = False
    return result


# ---------------------------------------------------------------- comparing values

def _literal(text):
    try:
        return True, ast.literal_eval(text.strip())
    except Exception:
        return False, None


_PUNCT_SPACE = re.compile(r"\s*([,:;()\[\]{}<>=\-+*/])\s*")


def _collapse(line, output):
    """One line as text: quote style ignored, runs of whitespace count as one space (but never as none).
    For a repr (output=False) spacing around punctuation doesn't count either: Counter({'a':2}) is Counter({'a': 2})."""
    line = line.replace('"', "'")
    if not output:
        line = _PUNCT_SPACE.sub(r"\1", line)
    return " ".join(line.split())


def _lines(text):
    """Output as lines: \r\n is \n, trailing whitespace on each line and trailing blank lines don't count."""
    lines = [ln.rstrip() for ln in str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return lines


def strict_equal(a, b):
    """== that is type-aware for numbers: 3 != 3.0, True != 1, recursively inside containers."""
    if isinstance(a, (bool, int, float, complex)) or isinstance(b, (bool, int, float, complex)):
        return type(a) is type(b) and a == b
    if isinstance(a, (list, tuple)) or isinstance(b, (list, tuple)):
        return type(a) is type(b) and len(a) == len(b) and all(strict_equal(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) or isinstance(b, dict):
        return (type(a) is type(b) and len(a) == len(b)
                and all(any(strict_equal(k, k2) and strict_equal(v, b[k2]) for k2 in b) for k, v in a.items()))
    if isinstance(a, (set, frozenset)) or isinstance(b, (set, frozenset)):
        return (type(a) is type(b) and len(a) == len(b)
                and all(any(strict_equal(x, y) for y in b) for x in a))
    return a == b


def same_value(answer, actual_repr, printed=False, output=False, seq_lenient=False):
    """Equality between what Andrew typed and the real value (a repr, or printed text if printed=True).

    Numbers are type-aware (3 vs 3.0, True vs 1 differ). Lenient only about notation:
    typing ana for 'ana', " for ', and — for printed output, where quotes can't show — 'GOA' for GOA.
    Text of several lines is compared line by line: same number of lines, each pair equal by the
    one-value rules. Line endings, trailing spaces and trailing blank lines don't count.
    Inside a line that isn't a literal, a run of spaces counts as one, never as none. output=True is for
    program output (checks, the end of a run), where that is all; otherwise the text is a repr Andrew
    typed, and spacing around punctuation doesn't count (deque([1,2]) is deque([1, 2])).
    seq_lenient=True (LeetCode-section checks): a printed tuple and list are the same answer at the top level of
    a line, as LeetCode accepts either as a returned sequence; elements stay strict, nested ones included.
    """
    if answer is None:
        return False
    answer, actual_repr = str(answer).strip(), str(actual_repr).strip()
    ok_a, a = _literal(answer)
    if printed and ok_a and isinstance(a, str) and _lines(a) == _lines(actual_repr):
        return True  # print shows GOA for the string 'GOA'; the quotes are notation, not a divergence
    got, want = _lines(answer), _lines(actual_repr)
    if len(got) != len(want):
        return False
    if len(got) <= 1:
        return _same_line(answer, actual_repr, output, seq_lenient)
    return all(_same_line(g, w, output, seq_lenient) for g, w in zip(got, want))


def _same_line(answer, actual_repr, output, seq_lenient=False):
    """One value (or one line of output): literals compare as values, else as text."""
    answer, actual_repr = answer.strip(), actual_repr.strip()
    ok_a, a = _literal(answer)
    ok_b, b = _literal(actual_repr)
    if ok_a and ok_b:
        # a written tuple or list on both sides: 0, 1 is a tuple to literal_eval, but not a printed sequence
        if seq_lenient and {type(a), type(b)} == {list, tuple} and answer[0] in "([" and actual_repr[0] in "([":
            return len(a) == len(b) and all(strict_equal(x, y) for x, y in zip(a, b))
        return strict_equal(a, b)
    if ok_b and isinstance(b, str):  # typed ana for 'ana'
        return answer.strip("'\"") == b
    return _collapse(answer, output) == _collapse(actual_repr, output)


_FOREVER_WORDS = ("forever", "never end", "never ends", "never stop", "never stops", "never finish",
                  "infinite", "endless", "doesn't stop", "does not stop", "doesn't end", "does not end",
                  "keeps going", "keeps looping", "hangs", "step limit", "steplimit")


def _predicts_forever(prediction):
    """For a run stopped at the step limit: did Andrew predict a loop that never ends?"""
    text = str(prediction).lower().replace("’", "'")
    return any(w in text for w in _FOREVER_WORDS)


_NEGATION = re.compile(r"\b(no|not|never|without|nothing|doesn't|won't|isn't)\b")
_CLAUSE_BREAK = re.compile(r"[,.;:!?\n]|\bbut\b")


def _predicts_error(prediction, err_type):
    """Did Andrew predict this error? He must name its type as a word (any case) in a clause where no
    negation word (no, not, never, without, nothing, doesn't, won't, isn't; so also does not, will not)
    comes before it: "raises a KeyError" yes, "no KeyError, prints 3" no. Clauses end at , . ; : ! ? or "but"."""
    text = str(prediction).lower().replace("’", "'")
    for m in re.finditer(r"\b" + re.escape(err_type.lower()) + r"\b", text):
        clause = _CLAUSE_BREAK.split(text[:m.start()])[-1]
        if not _NEGATION.search(clause):
            return True
    return False


def _error_text(err):
    return f"{err['type']}: {err['message']}" if err else ""


# ---------------------------------------------------------------- complexity race (Task 133, slice 1)

# Growing-input builders, keyed by problem id — code, not JSON, for this slice (no input language).
# Each takes a size n and returns the run's data {name: value}.
COMPLEXITY_BUILDERS = {
    # Two Sum: no pair sums to 2n+1, so the draft and the fix both scan everything and print [].
    "140": lambda n: {"case": [list(range(1, n + 1)), 2 * n + 1]},
}


def complexity_race(problem_id, runner=None):
    """Run the problem's draft and fix on growing inputs and count their steps.

    Sizes come from the problem JSON's `complexity.sizes`; the input for each size from
    COMPLEXITY_BUILDERS. runner(code, data) traces one run (default run_trace; the server passes
    its warm-session tracer). Raises ProblemError — the server's 404 — for an unknown id, a problem
    with no `complexity` block, or no builder for it.
    """
    p = get_problem(problem_id)  # ProblemError if unknown
    sizes = (p.get("complexity") or {}).get("sizes")
    if not sizes or problem_id not in COMPLEXITY_BUILDERS:
        raise ProblemError(f"Problem {problem_id} has no complexity race.")
    runner = runner or run_trace
    build = COMPLEXITY_BUILDERS[problem_id]
    out = {"sizes": list(sizes), "draft_steps": [], "fix_steps": [], "draft_out": [], "fix_out": []}
    for n in sizes:
        for which, code in (("draft", p["draft_code"]), ("fix", p["fix"]["recommended"])):
            t = runner(code, build(n))
            out[f"{which}_steps"].append(sum(1 for s in t["steps"] if not s.get("resume")))  # line executions
            out[f"{which}_out"].append(t.get("stdout", "").strip())
            if t.get("error"):
                out.setdefault("errors", []).append({"size": n, "run": which, "type": t["error"]["type"]})
    return out


# ---------------------------------------------------------------- checkpoints

def find_step(trace, at):
    """The step a checkpoint's `at` addresses. Default: the first step matching {line, iteration}.
    With the optional `occurrence` (Task 132, 0-based): the Nth execution of that line, whatever its
    iteration label — so a 3rd+ recursive call (all labelled iteration 1) is addressable.
    A line that calls traced code is two steps (the call, then its "resume" step once the line completes):
    they count as one execution, and the resume step is returned, since checkpoints read the line's `after`."""
    steps = trace["steps"]

    def completed(i):
        j = steps[i].get("resumed_at")
        return (j, steps[j]) if isinstance(j, int) and 0 <= j < len(steps) else (i, steps[i])

    if "occurrence" in at:
        n = 0
        for i, s in enumerate(steps):
            if s["line"] == at["line"] and not s.get("resume"):
                if n == at["occurrence"]:
                    return completed(i)
                n += 1
        return None, None
    for i, s in enumerate(steps):
        if s["line"] == at["line"] and s["iteration"] == at["iteration"] and not s.get("resume"):
            return completed(i)
    return None, None


def choice_options(p, cp, phase_trace, other_trace):
    """Three tap-to-choose options for a kind=value checkpoint (Task 98), or None.

    The true option is what evaluate_checkpoint reveals on the checkpoint's own phase trace.
    The two wrong options are the first two distinct, non-empty strings from, in order:
    (a) the other phase's answer at the same coordinate; (b) the same var at neighbouring
    steps of both traces, nearest first; (c) every other var at the checkpoint step, both
    traces, name order; (d) every var at every other step, both traces, step then name order;
    (e) for at == "end", stdout-so-far at every step of both traces; (f) a numeric nudge of
    the true value. Shuffled deterministically by "<problem id>:<checkpoint id>".
    Outcome checkpoints have authored choices, so they return None.
    """
    import random
    if cp.get("kind") != "value":
        return None
    real = evaluate_checkpoint(cp, phase_trace, None)
    if not real.get("reached"):
        return None
    true = str(real["real"])
    wrong = []

    def offer(v):
        if len(wrong) < 2 and isinstance(v, str) and v.strip() and v != true and v not in wrong:
            wrong.append(v)

    traces = [phase_trace, other_trace]

    def anchor(t):
        steps = t["steps"]
        if not steps:
            return None
        if cp["at"] == "end":
            return len(steps) - 1
        idx, _ = find_step(t, cp["at"])
        if idx is None:  # not in this trace: anchor at the phase trace's index, clipped
            pidx = real.get("step_index") or 0
            idx = min(pidx, len(steps) - 1)
        return idx

    anchors = [anchor(t) for t in traces]
    # (a) the other phase's answer at the same coordinate
    other = evaluate_checkpoint(cp, other_trace, None)
    if other.get("reached"):
        offer(str(other["real"]))
    # (b) same var, neighbouring steps of both traces, nearest first
    var = cp.get("var")
    if var:
        reach = max(len(t["steps"]) for t in traces)
        for d in range(1, reach + 1):
            for t, a in zip(traces, anchors):
                if a is None:
                    continue
                for j in (a - d, a + d):
                    if 0 <= j < len(t["steps"]):
                        offer(t["steps"][j]["after"].get(var))
    # (c) every other var at the checkpoint step, both traces, name order
    for t, a in zip(traces, anchors):
        if a is not None:
            after = t["steps"][a]["after"]
            for name in sorted(after):
                if name != var:
                    offer(after[name])
    # (d) every var at every other step, both traces, step order then name order
    for t, a in zip(traces, anchors):
        for j, s in enumerate(t["steps"]):
            if j != a:
                for name in sorted(s["after"]):
                    offer(s["after"][name])
    # (e) end checkpoints: what had been printed by each step
    if cp["at"] == "end":
        for t in traces:
            for s in t["steps"]:
                offer((s.get("stdout") or "").strip())
    # (f) numeric nudge of the true value
    if len(wrong) < 2:
        try:
            val = ast.literal_eval(true)
        except Exception:
            val = None
        if isinstance(val, bool):
            offer(repr(not val))
        elif isinstance(val, (int, float)):
            unit = 1 if isinstance(val, int) else 1.0
            for k in range(1, 50):
                for sign in (1, -1):
                    offer(repr(val + sign * k * unit))
    if len(wrong) < 2:
        return None
    options = [true] + wrong
    random.Random(f"{p['id']}:{cp['id']}").shuffle(options)
    return {"options": options, "correct": options.index(true)}


def plan_options(p, bank):
    """Three restatements to pick from for the restate beat (Task 101): strings only.

    [model_restatement (the right job), blueprint (the draft's wrong plan), a sibling], where the
    sibling is the model_restatement of the next problem, cyclically by id, in the same skill group
    whose restatement differs from this problem's model and blueprint — else the next such problem
    in the whole bank. The right answer sits in slot (p's index in the id-sorted bank) % 3; the
    blueprint then the sibling fill the other slots in that order. No randomness.
    """
    bank = sorted(bank, key=lambda q: q["id"])
    ids = [q["id"] for q in bank]
    i = ids.index(p["id"])
    model, blueprint = p["model_restatement"], p["blueprint"]
    taken = {model.strip(), blueprint.strip()}

    def next_sibling(pool):
        order = sorted(pool, key=lambda q: q["id"])
        oids = [q["id"] for q in order]
        start = oids.index(p["id"]) if p["id"] in oids else -1
        for k in range(1, len(order) + 1):
            q = order[(start + k) % len(order)]
            if q["id"] != p["id"] and q["model_restatement"].strip() not in taken:
                return q["model_restatement"]
        return None

    sibling = next_sibling([q for q in bank if q["skill"] == p["skill"]]) or next_sibling(bank)
    slot = i % 3
    others = [blueprint, sibling]
    return [model if s == slot else others.pop(0) for s in range(3)]


def evaluate_checkpoint(cp, trace, prediction):
    """Compare one locked prediction against the real run. Returns the reveal record."""
    err = trace.get("error")
    res = {"id": cp["id"], "prediction": prediction, "reached": True,
           "line": None, "iteration": None, "step_index": None, "error": err}

    if cp["at"] == "end":
        res["step_index"] = len(trace["steps"]) - 1 if trace["steps"] else None
        printed = trace.get("stdout", "").strip()
        if err:
            res["real"] = (printed + "\n" if printed else "") + "stops with " + _error_text(err)
            res["line"] = err.get("line")
            res["correct"] = bool(prediction) and (
                _predicts_error(prediction, err["type"])
                or (err["type"] == "StepLimit" and _predicts_forever(prediction)))
        else:
            res["real"] = printed if printed else "(nothing printed)"
            res["correct"] = same_value(prediction, printed, printed=True, output=True) if printed else (
                str(prediction).strip().lower() in ("", "nothing", "(nothing printed)"))
        # an end reveal is about the whole run: "line N, at the end of the run", not the last line's loop label
        res["iteration"] = "end"
        if trace["steps"]:
            res["line"] = res["line"] or trace["steps"][-1]["line"]
        return res

    idx, step = find_step(trace, cp["at"])
    res["line"], res["iteration"] = cp["at"]["line"], cp["at"]["iteration"]
    if step is None:
        stop = trace["steps"][-1]["line"] if trace["steps"] else None
        res.update(reached=False, correct=False,
                   real=f"never reached — the run stopped at line {stop}"
                   + (f" ({_error_text(err)})" if err else ""))
        return res
    res["step_index"] = idx

    if cp["kind"] == "value":
        var = cp["var"]
        real = step["after"].get(var, "(not defined yet)")
        if step.get("error"):
            res["real"] = f"{real} — then the line stops with {_error_text(step['error'])}"
            res["correct"] = same_value(prediction, real, output=False)
        else:
            res["real"] = real
            res["correct"] = same_value(prediction, real, output=False)
        return res

    # outcome: which of the authored choices actually happened?
    actual_idx = None
    for i, ch in enumerate(cp["choices"]):
        m = ch["match"]
        if m.get("error") and step.get("error"):
            actual_idx = i
        elif not step.get("error"):
            if "var" in m and same_value(m["value"], step["after"].get(m["var"], ""), output=False):
                actual_idx = i
            elif m.get("unchanged") and step["before"] == step["after"]:
                actual_idx = i
        if actual_idx is not None:
            break
    chosen = prediction.get("choice") if isinstance(prediction, dict) else None
    label = cp["choices"][actual_idx]["label"] if actual_idx is not None else "something else"
    if step.get("error"):
        label = f"{label}: {_error_text(step['error'])}"
    elif actual_idx is None:
        var = cp["choices"][0]["match"].get("var")
        label = f"something else — {var} is {step['after'].get(var, '?')}" if var else "something else happened"
    res["real"] = label
    res["actual_choice"] = actual_idx
    res["correct"] = chosen is not None and chosen == actual_idx
    return res


def evaluate(code, data, checkpoints, predictions):
    trace = run_trace(code, data)
    results = [evaluate_checkpoint(cp, trace, predictions.get(cp["id"])) for cp in checkpoints]
    return {"trace": trace, "results": results}


# ---------------------------------------------------------------- checks (does the code do what we meant?)

def run_checks(code, checks, session=None, seq_lenient=False):
    """Run code on each check's input; pass = what it prints matches expected (same_value, output=True).
    seq_lenient: a top-level tuple/list difference doesn't count (LeetCode-section problems)."""
    out = []
    for c in checks:
        t = run_trace(code, c["input"], session=session)
        got = t.get("stdout", "").strip()
        if t.get("error"):
            got_text = (got + "\n" if got else "") + "stops with " + _error_text(t["error"])
            passed = False
        else:
            got_text = got if got else "(nothing printed)"
            passed = same_value(got, c["expected"], output=True, seq_lenient=seq_lenient)
        out.append({"input": c["input"], "expected": c["expected"], "got": got_text, "pass": passed})
    return {"results": out, "all_pass": all(r["pass"] for r in out)}


def expected_output(code, data):
    t = run_trace(code, data)
    return t.get("stdout", "").strip(), t.get("error")


# ---------------------------------------------------------------- verdicts & scheduling

def verdict_for(record):
    """clean | found | helped (teaching)   cold_pass | cold_helped | cold_not_yet (cold)."""
    hints = record.get("hints_used", 0)
    preds = record.get("predictions", [])
    misses = sum(1 for p in preds if not p.get("correct"))
    if record.get("mode") == "cold":
        if not record.get("fix_passed"):
            return "cold_not_yet"
        if hints > 0:
            return "cold_helped"
        if misses:
            return "cold_not_yet"  # it works, but he couldn't run his own code in his head yet
        return "cold_pass"
    if hints >= 2:
        return "helped"
    if misses == 0 and hints == 0:
        return "clean"
    return "found"


def schedule(item, verdict, today):
    """Mutates and returns the per-problem schedule item."""
    item = dict(item or {"ladder": None, "next_recheck": None, "closed": False, "closed_on": None})
    if item.get("closed"):
        if verdict in ("clean", "cold_pass"):  # still his: stays closed
            item["last_verdict"] = verdict
            return item
        item["closed"] = False  # anything short of a pass reopens it, from the first rung
        item["closed_on"] = None
    if verdict in ("clean",):
        item["ladder"] = 1
    elif verdict in ("found", "helped", "cold_not_yet", "cold_helped"):
        item["ladder"] = 0
    elif verdict == "cold_pass":
        step = item.get("ladder")
        if step is not None and step >= len(LADDER_DAYS) - 1:
            item["closed"] = True
            item["closed_on"] = today.isoformat()
            item["next_recheck"] = None
            item["last_verdict"] = verdict
            return item
        item["ladder"] = 0 if step is None else step + 1
    item["next_recheck"] = (today + dt.timedelta(days=LADDER_DAYS[item["ladder"]])).isoformat()
    item["last_verdict"] = verdict
    return item


def record_attempt(progress, record, today=None):
    today = today or dt.date.today()
    record = dict(record)
    record["date"] = today.isoformat()
    record["verdict"] = verdict_for(record)
    pid = record["problem_id"]
    items = progress.setdefault("items", {})
    items[pid] = schedule(items.get(pid), record["verdict"], today)
    record["next_recheck"] = items[pid]["next_recheck"]
    progress.setdefault("attempts", []).append(record)
    return record, items[pid]


def due_today(progress, today=None):
    today = (today or dt.date.today()).isoformat()
    return sorted(pid for pid, it in progress.get("items", {}).items()
                  if not it.get("closed") and it.get("next_recheck") and it["next_recheck"] <= today)
