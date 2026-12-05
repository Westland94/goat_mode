import glob
import os
import sys

sys.dont_write_bytecode = True  # no __pycache__ in the repo from here on

# pytest compiled this file before the line above ran; drop that one .pyc (and the folder if it is now empty).
_CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "__pycache__")
for _pyc in glob.glob(os.path.join(_CACHE, "conftest.*.pyc")):
    os.remove(_pyc)
if os.path.isdir(_CACHE) and not os.listdir(_CACHE):
    os.rmdir(_CACHE)

import pytest  # noqa: E402

import goat_testlib  # noqa: E402,F401  (sets up sys.path, GOAT_PROBLEMS and engine.run_trace)
from goat_testlib import WORKER_DIR  # noqa: E402


def _snapshot(mod):
    return dict(mod.__dict__)


def _restore(mod, saved):
    for k in list(mod.__dict__):
        if k not in saved:
            del mod.__dict__[k]
    for k, v in saved.items():
        if mod.__dict__.get(k, object()) is not v:
            mod.__dict__[k] = v


@pytest.fixture
def routes():
    """worker/routes.py as the worker runs it (engine.run_trace = routes._run_trace), with every global it or the
    user code it runs could damage put back afterwards: module globals of engine/tracer/stage_*/routes, the
    recursion limit, sys.stdout/stdin, the trace and profile hooks and sys.path."""
    saved_path = list(sys.path)
    if WORKER_DIR not in sys.path:
        sys.path.insert(0, WORKER_DIR)
    import engine
    import tracer
    import stage_check
    import stage_emitter
    saved = [(m, _snapshot(m)) for m in (engine, tracer, stage_check, stage_emitter)]  # before routes rebinds run_trace
    import routes as r
    saved.append((r, _snapshot(r)))
    saved_sys = (sys.getrecursionlimit(), sys.stdout, sys.stdin, sys.gettrace(), sys.getprofile())
    engine.run_trace = r._run_trace
    try:
        yield r
    finally:
        sys.settrace(saved_sys[3])
        sys.setprofile(saved_sys[4])
        sys.setrecursionlimit(saved_sys[0])
        sys.stdout, sys.stdin = saved_sys[1], saved_sys[2]
        for m, s in saved:
            _restore(m, s)
        sys.path[:] = saved_path
