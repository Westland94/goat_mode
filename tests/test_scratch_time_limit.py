"""Scratch Pad wall-clock budget: slow-but-stepping code stops itself and keeps its partial trace."""
import time

from goat_testlib import call_route

SLOW_LOOP = ("import time\n"
             "def tick(i):\n"
             "    time.sleep(0.02)\n"
             "    return i\n"
             "total = 0\n"
             "for i in range(200):\n"
             "    total += tick(i)\n"
             "print(total)\n")


def _scratch(routes, code, **extra):
    res = call_route(routes, "/api/scratch-trace", dict({"code": code}, **extra))
    assert res["status"] == 200
    return res["json"]


def test_slow_stepping_run_stops_at_time_limit_with_partial_trace(routes, monkeypatch):
    import tracer
    monkeypatch.setattr(routes, "SCRATCH_TIME_LIMIT", 0.3)
    t0 = time.monotonic()
    out = _scratch(routes, SLOW_LOOP)
    assert time.monotonic() - t0 < 1.5
    assert out["stopped"] == "time_limit"
    n = len(out["steps"])
    assert 10 < n < 1000
    assert out["error"]["type"] == "TimeLimit"
    assert out["error"]["message"] == f"Stopped after 0.3 seconds at step {n}."
    assert out["steps"][-1]["error"] == {"type": "TimeLimit", "message": out["error"]["message"]}
    assert all(s["error"] is None for s in out["steps"][:-1])
    assert out["error"]["line"] == out["steps"][-1]["line"]
    # the call stacks stay aligned with the steps, and calls into tick() were recorded
    assert len(out["stacks"]) == n
    assert any(st["depth"] == 2 for st in out["stacks"])
    assert out["timeout"] is False and out["truncated"] is True
    assert tracer.TIME_LIMIT is None   # put back after the run


def test_default_budget_is_under_the_shims_2_second_kill(routes):
    assert 0 < routes.SCRATCH_TIME_LIMIT < 2.0


def test_fast_run_is_untouched_by_the_budget(routes):
    out = _scratch(routes, "x = 0\nfor i in range(50):\n    x += i\nprint(x)\n")
    assert out["stopped"] is None and out["error"] is None and out["stdout"] == "1225\n"


def test_lesson_trace_route_ignores_the_scratch_budget(routes, monkeypatch):
    monkeypatch.setattr(routes, "SCRATCH_TIME_LIMIT", 0.05)
    code = "import time\nfor i in range(5):\n    time.sleep(0.03)\nprint('done')\n"
    res = call_route(routes, "/api/trace", {"code": code})
    assert res["json"]["error"] is None and res["json"]["stdout"] == "done\n"
    assert res["json"]["stopped"] is None
