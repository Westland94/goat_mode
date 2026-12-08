"""engine.load_all: only NNN-*.json files are problems, and the result is cached until a file changes."""
import json
import os
import shutil
import time

import pytest

from goat_testlib import PROBLEMS_DIR, engine


@pytest.fixture
def problems_copy(tmp_path, monkeypatch):
    """A private problems/ folder with three problems, index.json and a stray file."""
    names = sorted(fn for fn in os.listdir(PROBLEMS_DIR) if engine.PROBLEM_FILE.match(fn))[:3]
    for fn in names + ["index.json"]:
        shutil.copy(os.path.join(PROBLEMS_DIR, fn), tmp_path / fn)
    (tmp_path / "notes.json").write_text("not json")
    (tmp_path / "12-short.json").write_text("{}")
    monkeypatch.setattr(engine, "PROBLEMS_DIR", str(tmp_path))
    monkeypatch.setitem(engine._load_cache, "key", None)     # both put back after the test, so the real
    monkeypatch.setitem(engine._load_cache, "value", None)   # folder's cache entry still matches its key
    return tmp_path, names


def test_only_numbered_files_are_read(problems_copy):
    folder, names = problems_copy
    problems, errors = engine.load_all()
    assert len(problems) == 3 and errors == {}


def test_second_call_is_served_from_cache(problems_copy, monkeypatch):
    first = engine.load_all()
    opened = []
    real_open = open
    monkeypatch.setattr("builtins.open", lambda *a, **k: opened.append(a[0]) or real_open(*a, **k))
    second = engine.load_all()
    assert second is first   # the same cached tuple
    assert opened == []      # no file was read again


def test_modified_file_invalidates_the_cache(problems_copy):
    folder, names = problems_copy
    first = engine.load_all()
    path = folder / names[0]
    p = json.loads(path.read_text())
    p["title"] = "Changed title"
    path.write_text(json.dumps(p))
    second = engine.load_all()
    assert second is not first
    assert second[0][p["id"]]["title"] == "Changed title"


def test_touched_file_invalidates_the_cache(problems_copy):
    folder, names = problems_copy
    first = engine.load_all()
    st = os.stat(folder / names[1])
    os.utime(folder / names[1], ns=(st.st_atime_ns, st.st_mtime_ns + 1_000_000_000))
    assert engine.load_all() is not first


def test_added_or_removed_file_invalidates_the_cache(problems_copy):
    folder, names = problems_copy
    first = engine.load_all()
    os.remove(folder / names[2])
    second = engine.load_all()
    assert second is not first and len(second[0]) == 2


def test_get_problem_returns_a_copy(problems_copy):
    pid = next(iter(engine.load_all()[0]))
    engine.get_problem(pid)["title"] = "mutated"
    assert engine.get_problem(pid)["title"] != "mutated"


def test_repeat_call_is_fast():
    engine.load_all()
    t0 = time.perf_counter()
    for _ in range(20):
        engine.load_all()
    assert (time.perf_counter() - t0) / 20 < 0.005
