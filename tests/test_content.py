"""Lesson content: every problem loads, its recommended fix passes its checks and its draft fails one."""
import pytest

from goat_testlib import engine, valid_problems

PROBLEMS = valid_problems()


def test_problems_load():
    assert len(PROBLEMS) >= 179


@pytest.mark.parametrize("pid", sorted(PROBLEMS))
def test_fix_passes_all_checks(pid):
    p = PROBLEMS[pid]
    res = engine.run_checks(p["fix"]["recommended"], p["checks"])
    failed = [r for r in res["results"] if not r["pass"]]
    assert res["all_pass"], f"{pid}: fix.recommended fails {len(failed)} check(s): {failed}"


@pytest.mark.parametrize("pid", sorted(PROBLEMS))
def test_draft_fails_a_check(pid):
    p = PROBLEMS[pid]
    res = engine.run_checks(p["draft_code"], p["checks"])
    assert not res["all_pass"], f"{pid}: draft_code passes every check"


def test_problem_files_have_no_load_errors():
    _, errors = engine.load_all()
    real = {fn: errs for fn, errs in errors.items() if fn != "index.json"}
    assert real == {}


@pytest.mark.xfail(strict=True, reason="index.json is read as a problem; fixed in T13")
def test_index_json_is_not_read_as_a_problem():
    _, errors = engine.load_all()
    assert errors == {}
