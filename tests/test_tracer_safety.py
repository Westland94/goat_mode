"""The tracer's snapshots never break or change the program they watch, and user code runs like a script."""
import builtins

import tracer
from goat_testlib import call_route, run_trace


def test_repr_that_always_raises_shows_a_placeholder_and_tracing_continues():
    code = ("class Bad:\n"
            "    def __repr__(self):\n"
            "        raise ValueError(\"no\")\n"
            "\n"
            "def make():\n"
            "    b = Bad()\n"
            "    return b\n"
            "\n"
            "g = make()\n"
            "print(\"done\")\n"
            "x = 2\n")
    t = run_trace(code)
    assert t["error"] is None
    assert t["stdout"] == "done\n"
    assert [s["line"] for s in t["steps"]][-2:] == [10, 11]          # traced to the end
    local = next(s for s in t["steps"] if s["line"] == 7)
    assert local["before"]["b"] == "<unprintable Bad>"               # a local
    assert t["steps"][-1]["after"]["g"] == "<unprintable Bad>"       # a global, same wording
    assert t["steps"][-1]["after"]["x"] == "2"


def test_printing_repr_is_dropped_but_program_prints_are_kept():
    code = ("class A:\n"
            "    def __repr__(self):\n"
            "        print(\"side\")\n"
            "        return \"A()\"\n"
            "a = A()\n"
            "print(\"one\")\n"
            "print(a)\n")
    t = run_trace(code)
    assert t["error"] is None
    assert t["stdout"] == "one\nside\nA()\n"   # print(a) calls __repr__ for real: that print counts
    assert t["steps"][-1]["after"]["a"] == "A()"
    assert next(s for s in t["steps"] if s["line"] == 6)["stdout"] == "one\n"


def test_long_repr_is_capped():
    t = run_trace("big = list(range(5000))\nsmall = [1, 2]\n")
    shown = t["steps"][-1]["after"]["big"]
    assert len(shown) == tracer.MAX_REPR + 1
    assert shown.endswith("…")
    assert shown.startswith("[0, 1, 2")
    assert t["steps"][-1]["after"]["small"] == "[1, 2]"


def test_exception_with_failing_str_is_reported():
    code = ("class E(Exception):\n"
            "    def __str__(self):\n"
            "        raise RuntimeError(\"no\")\n"
            "raise E()\n")
    t = run_trace(code)
    assert t["error"]["type"] == "E"
    assert t["error"]["line"] == 4
    assert t["error"]["message"] == "<unprintable E>"


def test_user_code_runs_as_main():
    t = run_trace("print(__name__)\n")
    assert t["stdout"] == "__main__\n"


def test_input_writes_prompt_then_raises_input_not_supported():
    t = run_trace("x = 1\nname = input(\"name? \")\nprint(name)\n")
    err = t["error"]
    assert err["type"] == "InputNotSupported"
    assert err["line"] == 2
    assert err["message"] == tracer.INPUT_MESSAGE
    assert t["stdout"] == "name? "
    assert t["steps"][-1]["line"] == 2
    assert t["steps"][-1]["error"]["type"] == "InputNotSupported"
    assert builtins.input is not tracer._input   # the real builtins module is untouched


def test_input_error_can_be_caught_like_any_exception():
    t = run_trace("try:\n    input()\nexcept Exception as e:\n    print(type(e).__name__)\n")
    assert t["error"] is None
    assert t["stdout"] == "InputNotSupported\n"


def test_scratch_route_reports_input_not_supported(routes):
    res = call_route(routes, "/api/scratch-trace", {"code": "name = input(\"name? \")\n"})
    assert res["status"] == 200
    out = res["json"]
    assert out["error"]["type"] == "InputNotSupported"
    assert out["error"]["line"] == 1
    assert out["stdout"] == "name? "


def test_scratch_route_survives_unprintable_return_values(routes):
    # the route's call-stack recorder shows return values with tracer.show too
    code = ("class Bad:\n"
            "    def __repr__(self):\n"
            "        print(\"side\")\n"
            "        raise ValueError(\"no\")\n"
            "def f():\n"
            "    return Bad()\n"
            "b = f()\n"
            "print(\"ok\")\n")
    res = call_route(routes, "/api/scratch-trace", {"code": code})
    assert res["status"] == 200
    assert res["json"]["error"] is None
    assert res["json"]["stdout"] == "ok\n"
