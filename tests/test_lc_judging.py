"""LeetCode-section judging: a printed tuple and list are the same answer at the top level, for those problems only."""
import pytest

from goat_testlib import call_route, engine, valid_problems

PROBLEMS = valid_problems()
LC = sorted(pid for pid, p in PROBLEMS.items() if p.get("section") == "leetcode")


def _passes(code, expected, lenient):
    return engine.run_checks(code, [{"input": {}, "expected": expected}], seq_lenient=lenient)["all_pass"]


@pytest.mark.parametrize("code, expected", [
    ("print((0, 1))", "[0, 1]"),
    ("print([0, 1])", "(0, 1)"),
    ("print(())", "[]"),
    ("print((0, 1))\nprint([2])", "[0, 1]\n(2,)"),   # each printed line on its own
])
def test_lc_tuple_and_list_match(code, expected):
    assert _passes(code, expected, lenient=True)
    assert not _passes(code, expected, lenient=False)


@pytest.mark.parametrize("code, expected", [
    ("print([(0, 1)])", "[[0, 1]]"),      # nested: still strict
    ("print(([0, 1],))", "[(0, 1)]"),
    ("print((0.0, 1))", "[0, 1]"),        # numbers: still type-aware
    ("print((True, 1))", "[1, 1]"),
    ("print((0, 1, 2))", "[0, 1]"),
    ("print({0, 1})", "[0, 1]"),          # only tuple/list
    ("print('0, 1')", "[0, 1]"),
])
def test_lc_leniency_is_top_level_only(code, expected):
    assert not _passes(code, expected, lenient=True)


def test_lc_problems_surveyed():
    assert LC == [str(i) for i in range(140, 181)]


def test_route_lenient_for_leetcode_problem(routes):
    code = ("def two_sum(nums, target):\n    seen = {}\n    for i, x in enumerate(nums):\n"
            "        if target - x in seen:\n            return (seen[target - x], i)\n        seen[x] = i\n\n"
            "nums, target = case\nprint(two_sum(nums, target))\n")
    res = call_route(routes, "/api/checks", {"problem_id": "140", "code": code})["json"]
    assert res["all_pass"], res
    assert res["results"][0]["got"] == "(0, 1)"


def test_route_strict_for_other_problems(routes):
    checks = [{"input": {}, "expected": "[1, 2]"}]
    res = call_route(routes, "/api/checks", {"problem_id": "001", "code": "print((1, 2))", "checks": checks})["json"]
    assert res["all_pass"] is False
    res = call_route(routes, "/api/checks", {"problem_id": "140", "code": "print((1, 2))", "checks": checks})["json"]
    assert res["all_pass"] is True


@pytest.mark.parametrize("pid", LC)
def test_lc_content_under_leniency(pid):
    p = PROBLEMS[pid]
    assert engine.run_checks(p["fix"]["recommended"], p["checks"], seq_lenient=True)["all_pass"]
    assert not engine.run_checks(p["draft_code"], p["checks"], seq_lenient=True)["all_pass"]


def test_end_prediction_stays_strict():
    # predicting what code prints is about the exact output: [0, 1] for a printed (0, 1) is a wrong call
    cp = {"id": "C1", "at": "end", "kind": "value"}
    trace = {"steps": [{"line": 1}], "stdout": "(0, 1)\n", "error": None}
    assert engine.evaluate_checkpoint(cp, trace, "[0, 1]")["correct"] is False
    assert engine.evaluate_checkpoint(cp, trace, "(0, 1)")["correct"] is True


def test_judging_note_is_optional_but_not_empty():
    p = dict(PROBLEMS["140"])
    assert engine.validate_problem(p) == []
    assert engine.validate_problem(dict(p, judging_note="It's judged on what it prints: print(x).")) == []
    assert engine.validate_problem(dict(p, judging_note="")) != []
    assert engine.validate_problem(dict(p, judging_note=3)) != []


def test_judging_notes_where_authored():
    have = sorted(pid for pid, p in PROBLEMS.items() if "judging_note" in p)
    assert have == ["149", "150", "154", "167"]
    for pid in have:
        assert "print(" in PROBLEMS[pid]["judging_note"]
