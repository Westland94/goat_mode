"""Call lines and scope: a line that calls the problem's own code is a call step, the callee's lines, then a
resume step for the same line; snapshots come only from the step's own frame; steps say which scope they ran in."""
from goat_testlib import call_route, engine, run_trace

F_X = ("def f(n):\n"
       "    return n*2\n"
       "x = f(3)\n"
       "y = x + 1\n")


def _kind(s):
    return "call" if s.get("calls") else "resume" if s.get("resume") else "line"


def _shape(t):
    return [(s["line"], _kind(s)) for s in t["steps"]]


def test_call_line_is_a_call_step_then_a_resume_step():
    t = run_trace(F_X)
    assert t["error"] is None
    assert _shape(t) == [(1, "line"), (3, "call"), (2, "line"), (3, "resume"), (4, "line")]
    call, inner, resume = t["steps"][1], t["steps"][2], t["steps"][3]
    assert call["after"] == {} and "n" not in call["after"]           # the caller's state as the call starts
    assert call["resumed_at"] == 3
    assert inner["after"] == {"n": "3"}
    assert resume["before"] == call["after"]
    assert resume["after"] == {"x": "6"}                               # x assigned, no callee local
    assert resume["iteration"] == call["iteration"] == 0
    assert t["steps"][4]["before"] == {"x": "6"}


def test_resume_step_stdout_is_at_completion():
    t = run_trace("def f():\n    print('in f')\n    return 1\nprint(f())\n")
    call = next(s for s in t["steps"] if s.get("calls"))
    resume = next(s for s in t["steps"] if s.get("resume"))
    assert call["stdout"] == ""
    assert resume["stdout"] == "in f\n1\n"


def test_several_calls_on_one_line_give_one_call_and_one_resume():
    t = run_trace("def f(n):\n    return n + 1\ny = f(1) + f(2)\nz = y\n")
    assert t["error"] is None
    assert _shape(t) == [(1, "line"), (3, "call"), (2, "line"), (2, "line"), (3, "resume"), (4, "line")]
    assert t["steps"][4]["after"] == {"y": "5"}
    _, step = engine.find_step(t, {"line": 3, "iteration": 0})
    assert step is t["steps"][4]


def test_nested_calls_keep_each_frame_to_itself():
    code = ("def f(n):\n"
            "    return n * 2\n"
            "def g(n):\n"
            "    m = f(n) + 1\n"
            "    return m\n"
            "x = g(5)\n")
    t = run_trace(code)
    assert t["error"] is None
    assert _shape(t) == [(1, "line"), (3, "line"), (6, "call"), (4, "call"), (2, "line"), (4, "resume"),
                         (5, "line"), (6, "resume")]
    g_call, g_resume = t["steps"][3], t["steps"][5]
    assert g_call["after"] == {"n": "5"}
    assert g_resume["after"] == {"n": "5", "m": "11"}
    assert t["steps"][4]["after"] == {"n": "5"}                         # f's own n, not g's m
    assert t["steps"][-1]["after"] == {"x": "11"}
    assert t["steps"][2]["resumed_at"] == 7 and t["steps"][3]["resumed_at"] == 5


def test_error_after_the_callee_returns_is_on_the_resume_step():
    t = run_trace("def f(n):\n    return n\nq = f(2) / 0\n")
    assert t["error"]["type"] == "ZeroDivisionError" and t["error"]["line"] == 3
    assert _shape(t) == [(1, "line"), (3, "call"), (2, "line"), (3, "resume")]
    assert t["steps"][-1]["error"]["type"] == "ZeroDivisionError"
    assert all(s["error"] is None for s in t["steps"][:-1])            # only the last step keeps the error


def test_error_raised_in_the_callee_stays_on_the_callee_line():
    t = run_trace("def g(n):\n    return 10 / n\nb = g(0)\nc = 1\n")
    assert t["error"]["type"] == "ZeroDivisionError" and t["error"]["line"] == 2
    assert _shape(t) == [(1, "line"), (3, "call"), (2, "line")]         # line 3 never completed
    assert t["steps"][-1]["error"]["type"] == "ZeroDivisionError"
    assert "resumed_at" not in t["steps"][1]


def test_handled_callee_error_still_completes_the_line():
    code = ("def g(n):\n"
            "    return 10 / n\n"
            "try:\n"
            "    a = g(0)\n"
            "except ZeroDivisionError:\n"
            "    a = -1\n")
    t = run_trace(code)
    assert t["error"] is None
    assert (4, "resume") in _shape(t)
    assert all(s["error"] is None for s in t["steps"])
    assert t["steps"][-1]["after"] == {"a": "-1"}


def test_find_step_returns_the_resume_step_for_both_paths():
    code = ("def fact(n):\n"
            "    if n <= 1:\n"
            "        return 1\n"
            "    return n * fact(n - 1)\n"
            "r = fact(3)\n")
    t = run_trace(code)
    steps = t["steps"]
    i, s = engine.find_step(t, {"line": 5, "iteration": 0})
    assert s.get("resume") and s["after"] == {"r": "6"} and i == len(steps) - 1
    # occurrence counts line executions: line 4 runs for n=3 then n=2 (call + resume count once)
    i0, s0 = engine.find_step(t, {"line": 4, "occurrence": 0})
    i1, s1 = engine.find_step(t, {"line": 4, "occurrence": 1})
    assert s0.get("resume") and s0["after"] == {"n": "3"}
    assert s1.get("resume") and s1["after"] == {"n": "2"}
    assert i1 < i0                                                      # the inner call finishes first
    assert engine.find_step(t, {"line": 4, "occurrence": 2}) == (None, None)


def test_value_checkpoint_on_a_call_line_reads_the_completed_line():
    t = run_trace(F_X)
    cp = {"id": "P1", "at": {"line": 3, "iteration": 0}, "kind": "value", "var": "x"}
    res = engine.evaluate_checkpoint(cp, t, "6")
    assert res["real"] == "6" and res["correct"] is True
    assert t["steps"][res["step_index"]].get("resume")


def test_choice_options_still_offer_three_at_a_call_line():
    t = run_trace(F_X)
    other = run_trace(F_X.replace("n*2", "n*3"))
    cp = {"id": "P1", "at": {"line": 3, "iteration": 0}, "kind": "value", "var": "x"}
    opts = engine.choice_options({"id": "999"}, cp, t, other)
    assert opts is not None and len(opts["options"]) == 3
    assert opts["options"][opts["correct"]] == "6"
    assert "9" in opts["options"]                                       # the other phase's answer


def test_for_loop_whose_body_calls_a_function():
    code = ("def add(a, b):\n"
            "    return a + b\n"
            "total = 0\n"
            "for v in [1, 2]:\n"
            "    total = add(total, v)\n"
            "print(total)\n")
    t = run_trace(code)
    got = [(s["line"], _kind(s), s["iteration"]) for s in t["steps"]]
    assert got == [(1, "line", 0), (3, "line", 0),
                   (4, "line", 1), (5, "call", 1), (2, "line", 1), (5, "resume", 1),
                   (4, "line", 2), (5, "call", 2), (2, "line", 2), (5, "resume", 2),
                   (4, "line", "after"), (6, "line", "after")]
    _, s = engine.find_step(t, {"line": 5, "iteration": 2})
    assert s["after"]["total"] == "3"


def test_while_header_that_calls_a_function():
    code = ("def check(i):\n"
            "    return i < 2\n"
            "i = 0\n"
            "while check(i):\n"
            "    i += 1\n"
            "print(i)\n")
    t = run_trace(code)
    got = [(s["line"], _kind(s), s["iteration"]) for s in t["steps"]]
    assert got == [(1, "line", 0), (3, "line", 0),
                   (4, "call", 1), (2, "line", 1), (4, "resume", 1), (5, "line", 1),
                   (4, "call", 2), (2, "line", 2), (4, "resume", 2), (5, "line", 2),
                   (4, "call", "after"), (2, "line", "after"), (4, "resume", "after"), (6, "line", "after")]


def test_scope_and_shadowed():
    code = ("nums = [1, 2]\n"
            "def f(n):\n"
            "    nums = n * 2\n"
            "    return nums\n"
            "x = f(3)\n")
    t = run_trace(code)
    for s in t["steps"]:
        if s["line"] in (1, 2, 5):
            assert s["scope"] == {"fn": "<module>", "locals": []}
    first, ret = [s for s in t["steps"] if s["line"] in (3, 4)]
    assert first["scope"] == {"fn": "f", "locals": ["n", "nums"], "shadowed": {"nums": "[1, 2]"}}
    assert first["after"]["nums"] == "6"                                # merged view: the local wins
    assert first["before"]["nums"] == "[1, 2]"                          # before the local exists
    assert ret["scope"]["shadowed"] == {"nums": "[1, 2]"}
    no_shadow = run_trace("def f(n):\n    return n\nf(1)\n")
    assert next(s for s in no_shadow["steps"] if s["line"] == 2)["scope"] == {"fn": "f", "locals": ["n"]}


def test_step_limit_with_calls_stops_at_the_cap():
    code = "def f(n):\n    return n + 1\ni = 0\nwhile True:\n    i = f(i)\n"
    t = run_trace(code)
    assert t["stopped"] == "step_limit"
    assert len(t["steps"]) == 2000
    assert t["steps"][-1]["error"]["type"] == "StepLimit"


def test_scratch_trace_keeps_stacks_for_programs_with_calls(routes):
    code = ("def fact(n):\n"
            "    if n <= 1:\n"
            "        return 1\n"
            "    return n * fact(n - 1)\n"
            "r = fact(3)\n"
            "print(r)\n")
    res = call_route(routes, "/api/scratch-trace", {"code": code})
    assert res["status"] == 200
    out = res["json"]
    steps, stacks = out["steps"], out.get("stacks")
    assert stacks is not None and len(stacks) == len(steps)
    for i, s in enumerate(steps):
        if s.get("calls") and "resumed_at" in s:
            assert stacks[s["resumed_at"]]["depth"] == stacks[i]["depth"]   # a resume step runs in its call's frame
    assert [st["depth"] for st in stacks] == [1, 1, 2, 2, 3, 3, 4, 4, 3, 2, 1, 1]


def test_end_results_say_end_not_a_loop_label():
    code = ("def total(nums):\n"
            "    s = 0\n"
            "    for v in nums:\n"
            "        s += v\n"
            "    return s\n"
            "print(total([1, 2]))\n")
    t = run_trace(code)
    end = {"id": "E", "at": "end", "kind": "value"}
    res = engine.evaluate_checkpoint(end, t, "3")
    assert res["iteration"] == "end" and res["line"] == 6 and res["correct"] is True
    assert t["steps"][-1]["iteration"] == 0          # the step's own label is unchanged
    err = run_trace("for i in range(2):\n    x = 1 / (1 - i)\n")
    res = engine.evaluate_checkpoint(end, err, "ZeroDivisionError")
    assert res["iteration"] == "end" and res["line"] == 2
    opts = engine.choice_options({"id": "999"}, end, t, run_trace(code.replace("s += v", "s = v")))
    assert opts is not None and opts["options"][opts["correct"]] == "3"


def test_scratch_trace_keeps_stacks_at_the_step_cap(routes):
    code = "def f(n):\n    return n + 1\ni = 0\nwhile True:\n    i = f(i)\n"
    out = call_route(routes, "/api/scratch-trace", {"code": code})["json"]
    assert out["stopped"] == "step_limit"
    assert len(out["steps"]) == 1000
    assert len(out["stacks"]) == 1000
