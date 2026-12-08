"""Judging: same_value, error predictions at the end, outcome labels, and the recheck schedule."""
import datetime as dt

import pytest

from goat_testlib import engine, run_trace

# (answer, real, printed, expected): the same in both modes (output=True and the default repr mode)
SAME_VALUE = [
    # one value: numbers are type-aware
    ("3", "3", False, True),
    ("  5  ", "5", False, True),
    ("-1", "-1", False, True),
    ("3", "3.0", False, False),
    ("3.0", "3", False, False),
    ("True", "1", False, False),
    ("1", "True", False, False),
    ("False", "False", False, True),
    # containers compare as values, whatever the spacing
    ("[1,2]", "[1, 2]", False, True),
    ("[1, 2, 3]", "[1, 2]", False, False),
    ("(1,2)", "[1, 2]", False, False),
    ("[1, 2.0]", "[1, 2]", False, False),
    ("{'a':1,'b':2}", "{'b': 2, 'a': 1}", False, True),
    ("{'a': 1}", "{'a': 1.0}", False, False),
    ("{1,2}", "{2, 1}", False, True),
    ("None", "None", False, True),
    # strings: typing ana for 'ana', and either quote style
    ("ana", "'ana'", False, True),
    ("'ana'", "'ana'", False, True),
    ('"ana"', "'ana'", False, True),
    ("ana", "'anna'", False, False),
    ("'GOA'", "GOA", True, True),            # print hides the quotes
    ("'GOA'", "GOA", False, False),
    ("'a\\nb'", "a\nb", True, True),         # a multi-line string typed as one literal
    # non-literal text: quote style and runs of spaces don't count
    ("Node(1)", "Node(1)", False, True),
    ('say "hi" now', "say 'hi' now", False, True),
    ("hello   world", "hello world", False, True),
    ("Hi, ana!", "Hi, ana!", False, True),
    (None, "3", False, False),
    ("", "", False, True),
    # several lines: compared line by line
    ("1\n2\n3", "1\n2\n3", False, True),
    ("1\n2\n3\n\n", "1\n2\n3", False, True),  # trailing blank lines
    ("1\n2\n3  ", "1\n2\n3", False, True),    # trailing spaces
    ("1  \n2", "1\n2", False, True),
    ("1\r\n2", "1\n2", False, True),          # Windows line endings
    ("[1,2]\n3", "[1, 2]\n3", False, True),   # each line by the one-value rules
    ("ana\nbob", "'ana'\n'bob'", False, True),
    ("3.0\n1", "3\n1", False, False),
    ("1\n2", "1\n2\n3", False, False),
    ("1\n\n2", "1\n2", False, False),         # a blank line inside counts
    ("2\n1", "1\n2", False, False),
    # wrong layouts that used to pass
    ("1 2 3", "1\n2\n3", False, False),
    ("1 2 3", "1\n2\n3", True, False),
    ("123", "1\n2\n3", False, False),
    ("12\n3", "1\n2\n3", False, False),
    ("1 2 fizz 4 buzz", "1\n2\nfizz\n4\nbuzz", False, False),
    ("12fizz4buzz", "1\n2\nfizz\n4\nbuzz", False, False),
    ("a b", "ab", False, False),
    ("ab", "a b", False, False),
    ("helloworld", "hello world", False, False),
    ("hello world", "helloworld", True, False),
]


@pytest.mark.parametrize("output", [True, False], ids=["output", "repr"])
@pytest.mark.parametrize("answer,real,printed,expected", SAME_VALUE)
def test_same_value_table(answer, real, printed, expected, output):
    assert engine.same_value(answer, real, printed=printed, output=output) is expected


# (answer, real, as output, as a typed repr): spacing around punctuation counts in output only
SAME_VALUE_BY_MODE = [
    ("Hi,ana!", "Hi, ana!", False, True),
    ("Hi, ana!", "Hi, ana!", True, True),
    ("Counter({'a':2})", "Counter({'a': 2})", False, True),
    ("deque([1,2])", "deque([1, 2])", False, True),
    ("Node(1)->Node(2)", "Node(1) -> Node(2)", False, True),
    ("Node(1) -> Node(2)", "Node(1) -> Node(2)", True, True),
    ("x = 1 + 2", "x=1+2", False, True),
    ("a: 1; b: 2", "a:1;b:2", False, True),
    ("Counter({'a': 3})", "Counter({'a': 2})", False, False),   # values still have to match
    ("deque([1,2])\nNode(1)", "deque([1, 2])\nNode(1)", False, True),  # line by line in both modes
    ("deque([1,2]) Node(1)", "deque([1, 2])\nNode(1)", False, False),
    ("a b", "ab", False, False),                                # spaces between words still count
    ("helloworld", "hello world", False, False),
    ("Node(1)Node(2)", "Node(1) Node(2)", False, True),          # ) is punctuation
]


@pytest.mark.parametrize("answer,real,as_output,as_repr", SAME_VALUE_BY_MODE)
def test_same_value_by_mode(answer, real, as_output, as_repr):
    assert engine.same_value(answer, real, output=True) is as_output
    assert engine.same_value(answer, real) is as_repr


def test_value_checkpoint_is_lenient_about_repr_spacing():
    t = run_trace("from collections import deque\nq = deque([1, 2])\n")
    cp = {"id": "V", "at": {"line": 2, "iteration": 0}, "kind": "value", "var": "q"}
    assert engine.evaluate_checkpoint(cp, t, "deque([1,2])")["correct"] is True
    assert engine.evaluate_checkpoint(cp, t, "deque([1,3])")["correct"] is False


def test_end_checkpoint_output_keeps_its_spaces():
    t = run_trace("print('Hi, ana!')\n")
    end = {"id": "E", "at": "end", "kind": "value"}
    assert engine.evaluate_checkpoint(end, t, "Hi,ana!")["correct"] is False
    assert engine.evaluate_checkpoint(end, t, "Hi, ana!")["correct"] is True


def test_checks_keep_output_spaces():
    res = engine.run_checks("print('Hi,ana!')\n", [{"input": {}, "expected": "Hi, ana!"}])
    assert res["all_pass"] is False


def test_fizzbuzz_on_one_line_fails_its_checks():
    one_line = "for i in range(1, 6):\n    print('fizz' if i % 3 == 0 else i, end=' ')\n"
    res = engine.run_checks(one_line, [{"input": {}, "expected": "1\n2\nfizz\n4\n5"}])
    assert res["all_pass"] is False


END = {"id": "E", "at": "end", "kind": "value"}


@pytest.fixture(scope="module")
def key_error_trace():
    t = run_trace("d = {}\nprint(d['a'])\n")
    assert t["error"]["type"] == "KeyError"
    return t


@pytest.mark.parametrize("prediction,correct", [
    ("KeyError", True),
    ("raises a KeyError", True),
    ("it crashes with keyerror", True),
    ("KeyError: 'a'", True),
    ("it doesn't print 3, it raises KeyError", True),
    ("not 3 but a KeyError", True),
    ("no KeyError, prints 3", False),
    ("it won't raise KeyError", False),
    ("it does not raise a KeyError", False),
    ("never a KeyError", False),
    ("prints 3", False),
    ("KeyErrors everywhere", False),   # the type must be a word of its own
    ("", False),
    (None, False),
])
def test_end_error_prediction(key_error_trace, prediction, correct):
    assert engine.evaluate_checkpoint(END, key_error_trace, prediction)["correct"] is correct


@pytest.mark.parametrize("prediction,correct", [
    ("it loops forever", True),
    ("it never ends", True),
    ("StepLimit", True),
    ("prints 1", False),
])
def test_step_limit_prediction_keeps_the_forever_words(prediction, correct):
    trace = {"steps": [{"line": 1, "iteration": 0, "before": {}, "after": {}}], "stdout": "",
             "error": {"type": "StepLimit", "message": "too many steps", "line": 1}}
    assert engine.evaluate_checkpoint(END, trace, prediction)["correct"] is correct


def test_something_else_label_names_the_choice_variable():
    t = run_trace("total = 5\n")
    cp = {"id": "O", "at": {"line": 1, "iteration": 0}, "kind": "outcome",
          "choices": [{"label": "total becomes 1", "match": {"var": "total", "value": "1"}},
                      {"label": "nothing happens", "match": {"unchanged": True}}]}
    res = engine.evaluate_checkpoint(cp, t, None)
    assert res["actual_choice"] is None
    assert res["real"] == "something else — total is 5"


def test_something_else_label_without_a_variable():
    t = run_trace("total = 5\n")
    cp = {"id": "O", "at": {"line": 1, "iteration": 0}, "kind": "outcome",
          "choices": [{"label": "nothing happens", "match": {"unchanged": True}}]}
    res = engine.evaluate_checkpoint(cp, t, None)
    assert res["actual_choice"] is None
    assert res["real"] == "something else happened"


TODAY = dt.date(2026, 1, 5)


def _closed():
    return {"ladder": 2, "next_recheck": None, "closed": True, "closed_on": "2026-01-01", "last_verdict": "cold_pass"}


@pytest.mark.parametrize("verdict", ["found", "helped", "cold_not_yet", "cold_helped"])
def test_a_miss_reopens_a_closed_item(verdict):
    item = engine.schedule(_closed(), verdict, TODAY)
    assert item["closed"] is False
    assert item["closed_on"] is None
    assert item["ladder"] == 0
    assert item["next_recheck"] == "2026-01-06"
    assert item["last_verdict"] == verdict
    progress = {"items": {"001": item}}
    assert engine.due_today(progress, TODAY) == []
    assert engine.due_today(progress, dt.date(2026, 1, 6)) == ["001"]


@pytest.mark.parametrize("verdict", ["clean", "cold_pass"])
def test_a_pass_keeps_a_closed_item_closed(verdict):
    item = engine.schedule(_closed(), verdict, TODAY)
    assert {k: item[k] for k in ("ladder", "next_recheck", "closed", "closed_on")} == \
        {"ladder": 2, "next_recheck": None, "closed": True, "closed_on": "2026-01-01"}
    assert engine.due_today({"items": {"001": item}}, dt.date(2027, 1, 1)) == []


def test_failed_cold_run_on_a_closed_item_comes_due_again():
    progress = {"items": {"001": _closed()}}
    record, item = engine.record_attempt(progress, {"problem_id": "001", "mode": "cold", "fix_passed": False}, TODAY)
    assert record["verdict"] == "cold_not_yet"
    assert record["next_recheck"] == "2026-01-06"
    assert item["closed"] is False
    assert engine.due_today(progress, dt.date(2026, 1, 6)) == ["001"]


def test_the_ladder_still_closes_on_the_last_cold_pass():
    item = None
    for verdict, day in (("clean", 1), ("cold_pass", 4), ("cold_pass", 11)):
        item = engine.schedule(item, verdict, dt.date(2026, 1, day))
    assert item["closed"] is True
    assert item["closed_on"] == "2026-01-11"
