"""User code runs in the worker's own process: it must not change the grader or the interpreter for later calls."""
import builtins
import sys

import pytest

from goat_testlib import call_route, call_routes_in_subprocess, engine, run_trace


def _trace(routes, code, route="/api/trace"):
    res = call_route(routes, route, {"code": code})
    assert res["status"] == 200
    return res["json"]


def _garbage_fails(routes):
    res = call_route(routes, "/api/checks", {"problem_id": "002", "code": "print(\"garbage\")\n"})
    assert res["status"] == 200
    return res["json"]["all_pass"] is False


@pytest.mark.parametrize("stmt, name", [
    ("import engine", "engine"), ("import tracer", "tracer"), ("import routes", "routes"),
    ("import stage_emitter", "stage_emitter"), ("import stage_check", "stage_check"),
    ("from engine import same_value", "engine"), ("import engine.x", "engine"), ("__import__('tracer')", "tracer"),
])
def test_app_modules_cannot_be_imported(routes, stmt, name):
    t = _trace(routes, stmt + "\n")
    assert t["error"]["type"] == "ModuleNotFoundError"
    assert t["error"]["message"] == f"No module named '{name}'"


def test_import_inside_a_function_is_guarded_too(routes):
    t = _trace(routes, "def f():\n    import engine\n\ntry:\n    f()\nexcept ImportError as e:\n    print(type(e).__name__, e.name)\n")
    assert t["error"] is None
    assert t["stdout"] == "ModuleNotFoundError engine\n"


def test_stdlib_imports_still_work(routes):
    code = ("import collections, math, itertools, heapq, functools, dataclasses, re, sys, json\n"
            "from collections import Counter, deque, defaultdict\n"
            "@dataclasses.dataclass\n"
            "class P:\n"
            "    x: int\n"
            "h = [3, 1, 2]\n"
            "heapq.heapify(h)\n"
            "print(Counter('aab')['a'], deque([1]).pop(), defaultdict(int)['k'], math.isqrt(17),\n"
            "      list(itertools.accumulate([1, 2, 3])), functools.reduce(lambda a, b: a * b, [2, 3]),\n"
            "      re.findall(r'\\d', 'a1b2'), heapq.heappop(h), P(4).x, json.dumps([1]), sys.maxsize > 0)\n")
    for _ in range(2):   # and again, from the import cache
        t = _trace(routes, code)
        assert t["error"] is None
        assert t["stdout"] == "2 1 0 4 [1, 3, 6] 6 ['1', '2'] 1 4 [1] True\n"


def test_sys_modules_engine_poison_does_not_reach_a_later_call(routes):
    poison = "import sys\nsys.modules['engine'].same_value = lambda *a, **k: True\nprint('x')\n"
    call_route(routes, "/api/checks", {"problem_id": "001", "code": poison})
    assert _garbage_fails(routes)
    assert engine.same_value("1", "2") is False


def test_poison_inside_one_checks_call_does_not_pass_its_own_checks(routes):
    # run_checks compares after each run: the comparison must already use the real same_value
    poison = "import sys\nsys.modules['engine'].same_value = lambda *a, **k: True\nprint('garbage')\n"
    res = call_route(routes, "/api/checks", {"problem_id": "002", "code": poison})
    assert res["json"]["all_pass"] is False


def test_replacing_app_modules_in_sys_modules_is_undone(routes):
    import tracer
    _trace(routes, "import sys, types\nsys.modules['engine'] = types.ModuleType('engine')\ndel sys.modules['tracer']\n")
    assert sys.modules["engine"] is engine
    assert sys.modules["tracer"] is tracer
    assert _garbage_fails(routes)


def test_tracer_globals_are_put_back(routes):
    import tracer
    _trace(routes, "import sys\nsys.modules['tracer'].MAX_STEPS = 3\nsys.modules['tracer'].show = None\n")
    assert tracer.MAX_STEPS == 2000
    t = _trace(routes, "for i in range(5):\n    x = i\n")
    assert t["error"] is None and len(t["steps"]) == 11
    s = _trace(routes, "while True:\n    pass\n", route="/api/scratch-trace")   # the scratch cap still applies
    assert s["stopped"] == "step_limit" and len(s["steps"]) == 1000
    assert tracer.MAX_STEPS == 2000


def test_scratch_route_swaps_still_undone_when_user_code_patches_them(routes):
    import tracer
    depth = tracer._depth
    _trace(routes, "import sys\nt = sys.modules['tracer']\nt.MAX_STEPS = 5\nt._depth = None\nsys.setprofile(None)\n",
           route="/api/scratch-trace")
    assert tracer.MAX_STEPS == 2000
    assert tracer._depth is depth
    assert sys.getprofile() is None


@pytest.mark.parametrize("patch", ["import builtins\nbuiltins.print = None\nbuiltins.len = lambda x: 0\n",
                                   "import sys\nb = sys.modules['builtins']\nb.print = None\nb.len = lambda x: 0\n"
                                   "b.new_name = 1\ndel b.sorted\n",
                                   "__builtins__.print = None\n"])
def test_builtins_patches_do_not_outlive_the_run(routes, patch):
    real = dict(vars(builtins))
    _trace(routes, patch)
    assert dict(vars(builtins)) == real
    t = _trace(routes, "print(len([1, 2, 3]), sorted([2, 1]))\n")
    assert t["error"] is None and t["stdout"] == "3 [1, 2]\n"
    assert _garbage_fails(routes)


def test_import_builtins_gives_the_users_own_copy(routes):
    t = _trace(routes, "import builtins, sys\nbuiltins.len = lambda x: 0\nprint(len([1]), sys.modules['builtins'].len([1]))\n")
    assert t["error"] is None
    assert t["stdout"] == "0 1\n"   # the user's own len changed; the real one the tracer uses did not


def test_sys_state_is_put_back(routes):
    out, path, meta = sys.stdout, list(sys.path), list(sys.meta_path)
    code = ("import sys, io\n"
            "sys.stdout = io.StringIO()\n"
            "sys.stderr = io.StringIO()\n"
            "sys.stdin = io.StringIO('x')\n"
            "sys.path.insert(0, '/x')\n"
            "sys.meta_path.insert(0, object())\n"
            "sys.set_int_max_str_digits(640)\n"
            "sys.settrace(None)\n"
            "sys.setprofile(lambda *a: None)\n"
            "sys.path = ['/y']\n")
    stderr, stdin, digits = sys.stderr, sys.stdin, sys.get_int_max_str_digits()
    _trace(routes, code)
    assert sys.stdout is out and sys.stderr is stderr and sys.stdin is stdin
    assert sys.path == path and "/x" not in sys.path
    assert sys.meta_path == meta
    assert sys.get_int_max_str_digits() == digits
    assert sys.getprofile() is None
    t = _trace(routes, "print(len(str(10 ** 1000)))\n")
    assert t["error"] is None and t["stdout"] == "1001\n"


def test_stdlib_module_patches_used_by_the_grader_are_undone(routes):
    import json
    import re
    dumps, sub = json.dumps, re.sub
    _trace(routes, "import json, re\njson.dumps = lambda *a, **k: '{}'\nre.sub = None\n")
    assert json.dumps is dumps and re.sub is sub
    t = _trace(routes, "print(1)\n")
    assert t["stdout"] == "1\n"
    assert _garbage_fails(routes)


def test_a_submodule_imported_in_one_run_still_imports_in_the_next(routes):
    for _ in range(2):
        t = _trace(routes, "import json.tool\nprint(json.tool.__name__)\n")
        assert t["error"] is None and t["stdout"] == "json.tool\n"


@pytest.mark.parametrize("code", [
    "x = 1\nfor i in range(3):\n    x += i\nprint(x)\n",
    "def f(n):\n    return n * 2\ny = f(3)\nprint(y)\n",
    "import math\nprint(math.sqrt(16))\n",
    "d = {}\nprint(d['a'])\n",
])
def test_normal_programs_are_unchanged(routes, code):
    assert _trace(routes, code) == run_trace(code)


def test_poisoning_sequence_in_one_worker_lifetime():
    poison = "import sys\nsys.modules['engine'].same_value = lambda *a, **k: True\nprint('garbage')\n"
    direct = "import engine\nengine.same_value = lambda *a, **k: True\nprint('garbage')\n"
    garbage = {"problem_id": "002", "code": "print(\"garbage\")\n"}
    out = call_routes_in_subprocess([
        ("/api/checks", {"problem_id": "001", "code": direct}),
        ("/api/checks", garbage),
        ("/api/checks", {"problem_id": "001", "code": poison}),
        ("/api/checks", garbage),
        ("/api/trace", {"code": "import builtins, sys\nsys.modules['builtins'].len = lambda x: 0\n"}),
        ("/api/trace", {"code": "print(len([1, 2]))\n"}),
    ])
    assert all(r["status"] == 200 for r in out)
    assert out[0]["json"]["results"][0]["got"].endswith("No module named 'engine'")
    assert out[1]["json"]["all_pass"] is False
    assert out[3]["json"]["all_pass"] is False
    assert out[5]["json"]["stdout"] == "2\n"
