"""The code's checks (routes._branches), returned with every /api/scratch-trace run: each if / elif / while with its
condition's text, the names it reads and its body / else lines. The page reads which way each check went from these
lines and the steps; nothing here depends on variable names."""
from goat_testlib import call_route


def _branches(routes, code, **extra):
    res = call_route(routes, "/api/scratch-trace", dict({"code": code}, **extra))
    assert res["status"] == 200
    return res["json"]["branches"]


def test_if_else(routes):
    code = "x = 3\nif x > 2:\n    y = 1\n    z = 2\nelse:\n    y = 0\nprint(y)\n"
    assert _branches(routes, code) == [
        {"line": 2, "kind": "if", "test": "x > 2", "names": ["x"], "body": [3, 4], "orelse": [6, 6], "handlers": []}]


def test_elif_chain(routes):
    code = ("n = 5\nif n < 0:\n    s = 'neg'\nelif n == 0:\n    s = 'zero'\nelif n < 10:\n    s = 'small'\n"
            "else:\n    s = 'big'\n")
    out = _branches(routes, code)
    assert [(b["line"], b["kind"], b["test"], b["body"], b["orelse"]) for b in out] == [
        (2, "if", "n < 0", [3, 3], [4, 9]),
        (4, "elif", "n == 0", [5, 5], [6, 9]),
        (6, "elif", "n < 10", [7, 7], [9, 9])]


def test_else_holding_an_if_is_not_an_elif(routes):
    code = "a = b = 1\nif a:\n    pass\nelse:\n    if b:\n        pass\n"
    assert [(b["line"], b["kind"]) for b in _branches(routes, code)] == [(2, "if"), (5, "if")]


def test_while(routes):
    code = "i = 0\nwhile i < 3:\n    i += 1\nprint(i)\n"
    assert _branches(routes, code) == [
        {"line": 2, "kind": "while", "test": "i < 3", "names": ["i"], "body": [3, 3], "orelse": None, "handlers": []}]


def test_if_inside_for_and_nested_ifs(routes):
    code = ("nums = [3, -1, 4]\nfor v in nums:\n    if v > 0:\n        if v % 2 == 0:\n            print('even')\n"
            "        else:\n            print('odd')\n    else:\n        print('neg')\n")
    out = _branches(routes, code)
    assert [(b["line"], b["kind"], b["test"], b["names"], b["body"], b["orelse"]) for b in out] == [
        (3, "if", "v > 0", ["v"], [4, 7], [9, 9]),
        (4, "if", "v % 2 == 0", ["v"], [5, 5], [7, 7])]


def test_if_continue_and_one_line_if(routes):
    code = "seen = set()\nfor node in 'abca':\n    if node in seen:\n        continue\n    if node: seen.add(node)\n"
    out = _branches(routes, code)
    assert [(b["line"], b["test"], b["names"], b["body"], b["orelse"]) for b in out] == [
        (3, "node in seen", ["node", "seen"], [4, 4], None),
        (5, "node", ["node"], [5, 5], None)]   # a one-line if: its body is on the test's own line


def test_long_test_is_capped_and_whitespace_collapsed(routes):
    cond = " and ".join(f"v{i} > {i}" for i in range(12))
    wrapped = cond.replace(" and ", " and\n    ", 2)   # a test over three lines
    code = "".join(f"v{i} = {i + 1}\n" for i in range(12)) + "if (" + wrapped + "):\n    pass\n"
    (b,) = _branches(routes, code)
    assert len(b["test"]) == 60 and b["test"].endswith("…") and "\n" not in b["test"] and "  " not in b["test"]
    assert b["names"] == sorted(f"v{i}" for i in range(12))


def test_handlers_around_a_check(routes):
    code = "d = {}\ntry:\n    if d['k']:\n        pass\nexcept KeyError:\n    d['k'] = 0\n"
    (b,) = _branches(routes, code)
    assert b["handlers"] == [[5, 6]]


def test_syntax_error_gives_no_branches(routes):
    assert _branches(routes, "if x >:\n    pass\n") == []


def test_branches_come_with_every_run(routes):
    # not only Graph mode: a run with or without a structure name
    code = "nums = [1, 2]\nfor v in nums:\n    if v > 1:\n        print(v)\n"
    assert [b["line"] for b in _branches(routes, code)] == [3]
    assert [b["line"] for b in _branches(routes, code, structure="nums")] == [3]
