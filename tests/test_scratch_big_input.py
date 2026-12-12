"""Scratch Pad big inputs: skip_setup, the scratch repr cap and repr cache, the packed stream, the scaled time budget."""
import random

import pytest

from goat_testlib import call_route


def _scratch(routes, code, **extra):
    res = call_route(routes, "/api/scratch-trace", dict({"code": code}, **extra))
    assert res["status"] == 200
    return res["json"]


def _unpack(out):
    """shim/goat-shim.mjs unpackTrace, in Python."""
    if not out.get("packed"):
        return out
    t = out["reprs"]
    for st in out["steps"]:
        for key in ("before", "after"):
            if isinstance(st.get(key), dict):
                st[key] = {n: t[i] for n, i in st[key].items()}
        sc = st.get("scope") or {}
        if isinstance(sc.get("shadowed"), dict):
            sc["shadowed"] = {n: t[i] for n, i in sc["shadowed"].items()}
    del out["reprs"], out["packed"]
    return out


SETUP_THEN_CALL = ("data = [3, 1, 2]\n"         # 1
                   "total = 0\n"                # 2
                   "def add(xs):\n"             # 3
                   "    s = 0\n"                # 4
                   "    for x in xs:\n"         # 5
                   "        s += x\n"           # 6
                   "    return s\n"             # 7
                   "total = add(data)\n"        # 8
                   "print(total)\n")            # 9


def test_skip_setup_starts_at_the_first_call(routes):
    out = _scratch(routes, SETUP_THEN_CALL, skip_setup=True)
    lines = [s["line"] for s in out["steps"]]
    assert lines[0] == 4                       # the first line of add(): lines 1-3 ran unrecorded
    assert 9 in lines                          # module lines after the call are recorded
    assert out["skipped_setup"] == {"lines": [1, 3]}   # line 8 makes the call: the start, not setup
    assert out["steps"][0]["before"]["data"] == "[3, 1, 2]"   # setup's variables are there from step 1
    assert len(out["stacks"]) == len(out["steps"])
    assert out["stdout"] == "6\n"


def test_skip_setup_off_by_default(routes):
    out = _scratch(routes, SETUP_THEN_CALL)
    assert out["steps"][0]["line"] == 1 and "skipped_setup" not in out


def test_skip_setup_needs_a_function(routes):
    out = _scratch(routes, "a = 1\nb = a + 1\nprint(b)\n", skip_setup=True)
    assert [s["line"] for s in out["steps"]] == [1, 2, 3] and "skipped_setup" not in out


def test_skip_setup_falls_back_when_nothing_is_called(routes):
    out = _scratch(routes, "def f():\n    return 1\nx = 2\nprint(x)\n", skip_setup=True)
    assert [s["line"] for s in out["steps"]][0] == 1 and out["stdout"] == "2\n"


def test_skip_setup_shows_a_setup_error(routes):
    out = _scratch(routes, "def f():\n    return 1\nx = 1 / 0\nf()\n", skip_setup=True)
    assert out["error"]["type"] == "ZeroDivisionError" and out["steps"]   # traced again in full, so the error has its step


def test_lambdas_and_comprehensions_dont_start_recording(routes):
    code = ("pairs = sorted([(2, 'b'), (1, 'a')], key=lambda p: p[0])\n"
            "sq = [x * x for x in range(3)]\n"
            "def show(v):\n"
            "    return v\n"
            "show(sq)\n")
    out = _scratch(routes, code, skip_setup=True)
    assert out["steps"][0]["line"] == 4


def test_scratch_repr_cap_and_lesson_cap(routes):
    import tracer
    big = "x = 'a' * 50000\nprint(len(x))\n"
    out = _scratch(routes, big)
    assert len(out["steps"][-1]["after"]["x"]) == 50002          # whole, quotes included
    assert tracer.MAX_REPR == 2000 and tracer.REPR_CACHE is None  # put back after the run
    lesson = call_route(routes, "/api/trace", {"code": big})["json"]
    assert len(lesson["steps"][-1]["after"]["x"]) == 2001        # lessons keep the 2,000 cut


def test_time_budget_scales_with_the_cap(routes):
    import tracer
    assert routes._scratch_time(1000) == 1.5
    assert routes._scratch_time(4000) == 6.0
    assert routes._scratch_time(10000) == routes.SCRATCH_TIME_LIMIT_MAX == 10.0
    assert _scratch(routes, "x = 1\n", max_steps=10000)["time_limit_s"] == 10.0
    assert tracer.TIME_LIMIT is None and tracer.MAX_STEPS == 2000


def test_packed_stream_round_trips(routes):
    code = SETUP_THEN_CALL + "text = 'abc' * 300\nfor i in range(3):\n    total += i\n"
    plain = _scratch(routes, code)
    packed = _scratch(routes, code, pack=True)
    assert packed["packed"] == 1 and len(packed["reprs"]) < sum(len(s["after"]) for s in packed["steps"])
    assert _unpack(packed)["steps"] == plain["steps"]


@pytest.mark.parametrize("code, expect", [
    # a dict of lists changed in place: never cached, so the new repr shows
    ("d = {'a': [1] * 80}\nd['a'].append(2)\nx = 0\n", lambda r: r.endswith("1, 2]}")),
    # a flat dict re-bound key to an equal-but-different object: the id snapshot catches it
    ("d = {k: k for k in range(60)}\nd[5] = 'five'\nx = 0\n", lambda r: "5: 'five'" in r),
    # same list object, item replaced in place
    ("xs = list(range(80))\nxs[0] = 'z'\nx = 0\n", lambda r: r.startswith("['z', 1")),
])
def test_repr_cache_never_shows_a_stale_value(routes, code, expect):
    out = _scratch(routes, code)
    name = code.split(" ")[0]
    assert expect(out["steps"][-1]["after"][name])


def _day7_input(n_need=160, n_other=630, seed=7):
    rnd = random.Random(seed)
    rules = {}

    def make(names):
        for i, nm in enumerate(names):
            back = lambda: names[i - 1 - rnd.randrange(min(i, 12))]
            if i < 12 or rnd.randrange(5) == 0:
                rules[nm] = f"{nm} is at {rnd.randrange(1000, 9999)},{rnd.randrange(1000, 9999)}"
            elif rnd.randrange(2):
                rules[nm] = f"{nm} is {rnd.randrange(-200, 200):+d},{rnd.randrange(-200, 200):+d} from {back()}"
            else:
                rules[nm] = f"{nm} is between {back()} and {back()}"
    need = [f"KQ{i:03d}" for i in range(n_need)]
    make(need)
    make([f"XZ{i:03d}" for i in range(n_other)])
    rules["SHOVEL"] = f"SHOVEL is between {need[-1]} and {need[-2]}"
    lines = list(rules.values())
    rnd.shuffle(lines)
    return "\n".join(lines)


DAY7_CODE = '''text = """{text}"""
defs = {{}}
for line in text.splitlines():
    name, rest = line.split(" is ")
    if rest.startswith("at "):
        x, y = rest[3:].split(",")
        defs[name] = ("at", int(x), int(y))
    elif rest.startswith("between "):
        a, b = rest[8:].split(" and ")
        defs[name] = ("between", a, b)
    else:
        off, base = rest.split(" from ")
        dx, dy = off.split(",")
        defs[name] = ("from", base, int(dx), int(dy))
memo = {{}}
def where(name):
    if name in memo:
        return memo[name]
    rule = defs[name]
    if rule[0] == "at":
        pos = (rule[1], rule[2])
    elif rule[0] == "from":
        bx, by = where(rule[1])
        pos = (bx + rule[2], by + rule[3])
    else:
        ax, ay = where(rule[1])
        bx, by = where(rule[2])
        pos = ((ax + bx) // 2, (ay + by) // 2)
    memo[name] = pos
    return pos
print(where("SHOVEL"))
'''


def test_a_full_size_day7_input_runs_through(routes):
    text = _day7_input()
    assert len(text) > 20000 and text.count("\n") + 1 == 791
    out = _unpack(_scratch(routes, DAY7_CODE.format(text=text), skip_setup=True, pack=True, max_steps=10000))
    assert out["stopped"] is None and out["error"] is None
    assert out["skipped_setup"]["lines"][0] == 1
    defs = out["steps"][-1]["after"]["defs"]
    assert defs.endswith(")}") and defs.count(": (") == 791    # whole: the stage can read every rule
    assert out["stdout"].startswith("(") and len(out["stacks"]) == len(out["steps"])
