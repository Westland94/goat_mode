"""Known bugs, each written as the CORRECT behaviour and marked xfail(strict=True).

A fix flips its test to XPASS, which strict mode reports as a failure: remove the marker in the same change.
"""
import datetime as dt
import io
import sys

import pytest

from goat_testlib import call_route, call_routes_in_subprocess, engine, run_trace


def _bug(reason):
    return pytest.mark.xfail(strict=True, reason=reason)


@_bug("B1: snapshotting self inside __init__ calls a __repr__ that reads an attribute not set yet")
def test_b1_repr_reading_attribute_runs():
    code = ("class Node:\n"
            "    def __init__(self, val):\n"
            "        self.val = val\n"
            "    def __repr__(self):\n"
            "        return f\"Node({self.val})\"\n"
            "\n"
            "head = Node(1)\n"
            "print(head)\n")
    t = run_trace(code)
    assert t["error"] is None
    assert t["stdout"] == "Node(1)\n"


@_bug("B1b: a __repr__ that prints adds to the program's stdout every time a step is snapshotted")
def test_b1b_printing_repr_does_not_leak_into_stdout():
    code = ("class A:\n"
            "    def __repr__(self):\n"
            "        print(\"side\")\n"
            "        return \"A()\"\n"
            "\n"
            "a = A()\n"
            "b = 1\n"
            "print(\"done\")\n")
    t = run_trace(code)
    assert t["error"] is None
    assert t["stdout"] == "done\n"


@_bug("B2: code runs with __name__ == '__goat__', so the __main__ guard skips main()")
def test_b2_main_guard_runs_main():
    code = ("def main():\n"
            "    print(\"hi\")\n"
            "\n"
            "if __name__ == \"__main__\":\n"
            "    main()\n")
    t = run_trace(code)
    assert t["error"] is None
    assert t["stdout"] == "hi\n"


@_bug("B3: a call line's 'after' is snapshotted inside the callee (has n, not the assigned x)")
def test_b3_call_line_after_is_the_callers_scope():
    code = ("def f(n):\n"
            "    return n*2\n"
            "x = f(3)\n"
            "y = x + 1\n")
    t = run_trace(code)
    assert t["error"] is None
    step = next(s for s in t["steps"] if s["line"] == 3)
    assert step["after"].get("x") == "6"
    assert "n" not in step["after"]


@_bug("B5: input() fails with a raw stdin error instead of a clear InputNotSupported")
def test_b5_input_gives_a_clear_error(monkeypatch):
    monkeypatch.setattr(sys, "stdin", io.StringIO(""))
    t = run_trace("name = input(\"name? \")\nprint(name)\n")
    err = t["error"]
    assert err is not None
    assert err["type"] == "InputNotSupported"
    assert "input()" in err["message"]
    assert "[Errno 29] I/O error" not in err["message"]


@_bug("B8: same_value squashes all whitespace, so differently spaced output counts as equal")
def test_b8_same_value_respects_inner_whitespace():
    assert engine.same_value("1 2 3", "1\n2\n3") is False
    assert engine.same_value("Hi,ana!", "Hi, ana!") is False
    assert engine.same_value("1\n2\n3  ", "1\n2\n3") is True   # trailing spaces are fine
    assert engine.same_value("1\r\n2", "1\n2") is True       # so are Windows line endings


@_bug("B10: an end prediction that merely mentions the error's name is marked correct")
def test_b10_end_error_prediction_needs_to_predict_the_error():
    t = run_trace("d = {}\nprint(d['a'])\n")
    assert t["error"]["type"] == "KeyError"
    cp = {"id": "E", "at": "end", "kind": "value"}
    assert engine.evaluate_checkpoint(cp, t, "no KeyError, prints 3")["correct"] is False
    assert engine.evaluate_checkpoint(cp, t, "KeyError")["correct"] is True
    assert engine.evaluate_checkpoint(cp, t, "it raises a KeyError")["correct"] is True


@_bug("B11: the 'something else' outcome label always says 'counts is …' whatever the variable")
def test_b11_something_else_label_names_the_real_variable():
    t = run_trace("total = 5\n")
    cp = {"id": "O", "at": {"line": 1, "iteration": 0}, "kind": "outcome",
          "choices": [{"label": "total becomes 1", "match": {"var": "total", "value": "1"}},
                      {"label": "nothing happens", "match": {"unchanged": True}}]}
    res = engine.evaluate_checkpoint(cp, t, None)
    assert res["actual_choice"] is None
    assert "counts" not in res["real"]


@_bug("B12: a closed item that gets cold_not_yet stays closed, so it never comes due again")
def test_b12_cold_not_yet_reopens_a_closed_item():
    closed = {"ladder": 2, "next_recheck": None, "closed": True, "closed_on": "2026-01-01", "last_verdict": "cold_pass"}
    today = dt.date(2026, 1, 5)
    item = engine.schedule(closed, "cold_not_yet", today)
    assert item["closed"] is False
    assert item["closed_on"] is None
    assert item["next_recheck"]
    due_on = dt.date.fromisoformat(item["next_recheck"])
    assert engine.due_today({"items": {"001": item}}, due_on) == ["001"]


@_bug("B9: user code runs in the grader's process and can patch engine.same_value for later checks")
def test_b9_user_code_cannot_poison_the_grader(routes):
    poison = "import engine\nengine.same_value = lambda *a, **k: True\nprint(\"x\")\n"
    first = call_route(routes, "/api/checks", {"problem_id": "001", "code": poison})
    assert first["status"] == 200
    second = call_route(routes, "/api/checks", {"problem_id": "002", "code": "print(\"garbage\")\n"})
    assert second["status"] == 200
    assert second["json"]["all_pass"] is False


def test_routes_fixture_undid_the_poisoning():
    # Runs after the poisoning test above: the routes fixture must have put the grader back for later tests.
    import goat_testlib
    assert engine.same_value("1", "2") is False
    assert engine.run_trace is goat_testlib.run_trace
    assert engine.run_checks("print(\"garbage\")\n", [{"input": {}, "expected": "1"}])["all_pass"] is False


@_bug("B9: user code's sys.setrecursionlimit outlives its run and breaks the next one")
def test_b9_user_recursion_limit_does_not_outlive_the_run():
    depth = ("def depth(n):\n"
             "    return 0 if n == 0 else 1 + depth(n - 1)\n"
             "print(depth(80))\n")
    # one fresh process = one worker's lifetime (a shallow stack, like the worker's)
    first, second = call_routes_in_subprocess([
        ("/api/trace", {"code": "import sys\nsys.setrecursionlimit(50)\nprint(\"ok\")\n"}),
        ("/api/trace", {"code": depth}),
    ])
    assert first["status"] == 200 and second["status"] == 200
    assert second["json"]["error"] is None
    assert second["json"]["stdout"] == "80\n"


def _scratch_depth(routes, n):
    code = ("def depth(n):\n"
            "    return 0 if n == 0 else 1 + depth(n - 1)\n"
            f"print(depth({n}))\n")   # one step per call: n deep is ~n steps, inside the 1,000-step cap
    res = call_route(routes, "/api/scratch-trace", {"code": code})
    assert res["status"] == 200
    return res["json"]


def test_b6_scratch_recursion_300_deep_runs(routes):
    # Already fine (in CPython here and in the Pyodide page): kept as a guard for the B6 fix.
    out = _scratch_depth(routes, 300)
    assert out["error"] is None
    assert out["stdout"] == "300\n"


@_bug("B6: the scratch recursion limit (360) stops legitimate recursion ~350 deep; real Python allows ~1000")
def test_b6_scratch_recursion_400_deep_runs(routes):
    out = _scratch_depth(routes, 400)
    assert out["error"] is None
    assert out["stdout"] == "400\n"
