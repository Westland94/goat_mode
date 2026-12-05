"""Load py/engine.py and py/tracer.py the way the worker does, for tests and test tools.

The worker writes py/ and problems/ into /app and imports them; worker/routes.py rebinds engine.run_trace to
run tracer.run_one in-process. Here py/ goes on sys.path, GOAT_PROBLEMS points at the repo's problems/, and
engine.run_trace is rebound to `run_trace` below (the same steps as routes._run_trace).
"""
import copy
import json
import os
import subprocess
import sys

sys.dont_write_bytecode = True

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY_DIR = os.path.join(REPO, "py")
WORKER_DIR = os.path.join(REPO, "worker")
PROBLEMS_DIR = os.path.join(REPO, "problems")

os.environ["GOAT_PROBLEMS"] = PROBLEMS_DIR
if PY_DIR not in sys.path:
    sys.path.insert(0, PY_DIR)

import engine  # noqa: E402
import tracer  # noqa: E402


def run_trace(code, data=None, session=None):
    """routes._run_trace without the timeout switch: trace a deep copy of data, JSON round-trip, timeout False."""
    result = json.loads(json.dumps(tracer.run_one({"code": code, "data": copy.deepcopy(data or {})})))
    result["timeout"] = False
    return result


engine.run_trace = run_trace


def problem_data(data):
    """A problem's {name, value} data as the run's globals, as app.js sends it ({[d.name]: d.value})."""
    return {data["name"]: data["value"]} if isinstance(data, dict) and "name" in data else {}


def valid_problems():
    """Every valid problem, by id (sorted)."""
    problems, _ = engine.load_all()
    return dict(sorted(problems.items()))


TODAY = "2026-01-05"  # routes.handle needs an ISO date


def call_route(routes_mod, route, body=None, method="POST", progress=None, today=TODAY):
    """routes.handle with JSON in and out; returns the decoded {status, json, progress?}."""
    req = {"route": route, "method": method, "body": body, "progress": progress, "today": today}
    return json.loads(routes_mod.handle(json.dumps(req)))


_SUBPROCESS_DRIVER = r"""
import json, sys
sys.dont_write_bytecode = True
sys.path[:0] = [sys.argv[1], sys.argv[2]]
import routes
out = []
for req in json.loads(sys.stdin.read()):
    out.append(json.loads(routes.handle(json.dumps(req))))
sys.stdout.write(json.dumps(out))
"""


def call_routes_in_subprocess(calls, today=TODAY):
    """Run [(route, body), ...] through routes.handle in ONE fresh Python process, like one worker's lifetime.
    The stack there is as shallow as in the worker (pytest's own frames don't count against recursion limits)."""
    reqs = [{"route": route, "method": "POST", "body": body, "progress": None, "today": today} for route, body in calls]
    env = dict(os.environ, GOAT_PROBLEMS=os.path.join(REPO, "problems"), PYTHONDONTWRITEBYTECODE="1")
    proc = subprocess.run([sys.executable, "-B", "-c", _SUBPROCESS_DRIVER, os.path.join(REPO, "py"), WORKER_DIR],
                          input=json.dumps(reqs), capture_output=True, text=True, env=env, timeout=120)
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)
