"""Lesson routes: each trace has its own time limit, so one slow check is a Timeout on its own and the rest pass."""
import time

from goat_testlib import call_route, engine

# ~0.8 s of stepping work, then print the input back
SLOW_ECHO = ("import time\n"
             "for i in range(8):\n"
             "    time.sleep(0.1)\n"
             "print(x)\n")
# never ends, one slow step at a time (a fast loop meets the 2,000-step cap first)
SLOW_FOREVER = ("import time\n"
                "while True:\n"
                "    time.sleep(0.05)\n")
TIMEOUT_TEXT = "stops with Timeout: " + engine._TIMEOUT_RESULT["error"]["message"]


def _checks(routes, code, checks):
    res = call_route(routes, "/api/checks", {"problem_id": "001", "code": code, "checks": checks})
    assert res["status"] == 200
    return res["json"]


def test_six_slow_checks_all_pass(routes):
    import tracer
    checks = [{"input": {"x": i}, "expected": str(i)} for i in range(6)]
    t0 = time.monotonic()
    out = _checks(routes, SLOW_ECHO, checks)
    took = time.monotonic() - t0
    assert out["all_pass"], out["results"]
    assert [r["got"] for r in out["results"]] == [str(i) for i in range(6)]
    assert took > 6 * 0.75   # each check really ran ~0.8 s, more than the 2 s shim clock in total
    assert tracer.TIME_LIMIT is None   # put back after the call


def test_one_endless_check_times_out_alone(routes):
    code = ("if x == 2:\n"
            "    import time\n"
            "    while True:\n"
            "        time.sleep(0.05)\n"
            "print(x)\n")
    checks = [{"input": {"x": i}, "expected": str(i)} for i in range(4)]
    t0 = time.monotonic()
    out = _checks(routes, code, checks)
    assert time.monotonic() - t0 < routes.LESSON_TIME_LIMIT + 1.0
    assert [r["pass"] for r in out["results"]] == [True, True, False, True]
    assert out["results"][2]["got"] == TIMEOUT_TEXT
    assert out["all_pass"] is False


def test_timed_out_trace_is_exactly_the_timeout_result(routes, monkeypatch):
    monkeypatch.setattr(routes, "LESSON_TIME_LIMIT", 0.3)
    res = call_route(routes, "/api/trace", {"code": SLOW_FOREVER})
    assert res["status"] == 200
    assert res["json"] == engine._TIMEOUT_RESULT


def test_lesson_limit_is_under_the_shims_2_second_clock(routes):
    assert 0 < routes.LESSON_TIME_LIMIT < 2.0


def test_scratch_route_keeps_its_partial_trace(routes, monkeypatch):
    monkeypatch.setattr(routes, "SCRATCH_TIME_LIMIT", 0.3)
    res = call_route(routes, "/api/scratch-trace", {"code": SLOW_FOREVER})
    assert res["json"]["stopped"] == "time_limit" and res["json"]["steps"]
