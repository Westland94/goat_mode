"""Scratch Pad limits: Python's usual recursion headroom for user code, the step cap and its max_steps override."""
import sys

import pytest

from goat_testlib import call_route, call_routes_in_subprocess

DEPTH = ("def depth(n):\n"
         "    return 0 if n == 0 else 1 + depth(n - 1)\n"
         "print(depth({n}))\n")
RUNAWAY = "def f(n):\n    return f(n + 1)\nf(0)\n"
LOOP_400 = "total = 0\nfor i in range(400):\n    total += i\n    total -= 0\nprint(total)\n"


def _scratch(routes, code, **extra):
    res = call_route(routes, "/api/scratch-trace", dict({"code": code}, **extra))
    assert res["status"] == 200
    return res["json"]


def test_scratch_recursion_400_deep_runs(routes):
    out = _scratch(routes, DEPTH.format(n=400))
    assert out["error"] is None and out["stdout"] == "400\n"


def test_recursion_headroom_matches_python_in_a_worker_sized_process():
    # A fresh process has a stack as shallow as the worker's. Plain CPython (limit 1,000) runs depth(998) from a
    # script; the lesson route (2,000 steps) must run it too, and depth(1100) must stop with a RecursionError.
    ok, too_deep = call_routes_in_subprocess([
        ("/api/trace", {"code": DEPTH.format(n=998)}),
        ("/api/trace", {"code": DEPTH.format(n=1100)}),
    ])
    assert ok["json"]["error"] is None and ok["json"]["stdout"] == "998\n"
    assert too_deep["json"]["error"]["type"] == "RecursionError"


def test_runaway_recursion_ends_cleanly_with_stacks(routes):
    out = _scratch(routes, RUNAWAY)
    assert out["error"]["type"] in ("StepLimit", "RecursionError")
    assert out["steps"]
    assert len(out["stacks"]) == len(out["steps"])
    assert out["stacks"][-1]["depth"] >= 50   # the page's recursion-flavoured card reads this depth


def test_runaway_recursion_with_10000_steps_ends_cleanly(routes):
    out = _scratch(routes, RUNAWAY, max_steps=10000)
    assert out["error"]["type"] == "RecursionError"
    assert len(out["stacks"]) == len(out["steps"]) and out["stacks"][-1]["depth"] > 900


def test_finite_loop_stops_at_1000_then_finishes_with_10000(routes):
    capped = _scratch(routes, LOOP_400)
    assert capped["stopped"] == "step_limit" and len(capped["steps"]) == 1000
    assert capped["error"]["message"] == capped["steps"][-1]["error"]["message"] == "Stopped at the 1,000-step limit."
    full = _scratch(routes, LOOP_400, max_steps=10000)
    assert full["error"] is None and full["stdout"] == "79800\n"


@pytest.mark.parametrize("asked, cap", [
    (None, 1000), (5, 5), (0, 1), (-3, 1), (10000, 10000), (99999, 10000), (2500.7, 2500),
    ("5000", 1000), (True, 1000), (float("nan"), 1000), (float("inf"), 1000),
])
def test_max_steps_is_clamped(routes, asked, cap):
    assert routes._scratch_cap(asked) == cap


def test_max_steps_reaches_the_tracer(routes):
    out = _scratch(routes, "while True:\n    pass\n", max_steps=50)
    assert out["stopped"] == "step_limit" and len(out["steps"]) == 50
    out = _scratch(routes, "while True:\n    pass\n", max_steps=10 ** 9)
    assert len(out["steps"]) == 10000


def test_lesson_cap_untouched_by_scratch_max_steps(routes):
    _scratch(routes, "x = 1\n", max_steps=10000)
    out = call_route(routes, "/api/trace", {"code": "while True:\n    pass\n"})["json"]
    assert len(out["steps"]) == 2000


@pytest.mark.parametrize("code", [
    "x = 1\n",
    "import sys\nsys.setrecursionlimit(50)\nprint('ok')\n",
    "import sys\nsys.setrecursionlimit(50000)\nraise ValueError('boom')\n",
    RUNAWAY,
])
@pytest.mark.parametrize("route", ["/api/scratch-trace", "/api/trace"])
def test_recursion_limit_restored_after_a_run(routes, route, code):
    before = sys.getrecursionlimit()
    res = call_route(routes, route, {"code": code})
    assert res["status"] == 200
    assert sys.getrecursionlimit() == before
