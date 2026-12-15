"""Graph detection's static half (routes._name_usage), returned with every /api/scratch-trace as `usage`: how often
each name is looped over by key (`for x in NAME[...]`, comprehensions too) or looked up with a variable key
(`NAME[node]`), plus the first such expression as an example. Names never matter, only the shape of the code."""
from goat_testlib import call_route

ADJ_BFS = """from collections import deque
adj = {'A': ['B', 'C'], 'B': ['D'], 'C': ['D'], 'D': []}
seen = {'A'}
q = deque(['A'])
while q:
    node = q.popleft()
    for nxt in sorted(adj[node]):
        if nxt not in seen:
            seen.add(nxt)
            q.append(nxt)
"""


def _usage(routes, code, **extra):
    res = call_route(routes, "/api/scratch-trace", dict({"code": code}, **extra))
    assert res["status"] == 200
    return res["json"]["usage"]


def test_loop_over_subscript_counts_as_looped_and_subscripted(routes):
    u = _usage(routes, ADJ_BFS)
    assert u["adj"] == {"looped": 1, "subscripted": 1, "example": "adj[node]"}


def test_sent_without_a_structure_name(routes):
    # the page asks once without knowing the graph's name; usage is there anyway
    assert "adj" in _usage(routes, ADJ_BFS)
    assert "adj" in _usage(routes, ADJ_BFS, structure="nums")


def test_literal_keys_do_not_count(routes):
    u = _usage(routes, "g = {'A': ['B'], 'B': []}\nprint(g['A'], g['B'][0])\n")
    assert "g" not in u


def test_variable_key_and_comprehension(routes):
    code = ("routes = {1: [2], 2: [3], 3: []}\n"
            "def walk(n):\n    return [m for m in routes[n]]\n"
            "x = 1\nprint(routes[x], walk(1))\n")
    u = _usage(routes, code)
    assert u["routes"]["looped"] == 1 and u["routes"]["subscripted"] == 2
    assert u["routes"]["example"] == "routes[n]"   # a loop's subscript is the example, even when a lookup comes first


def test_list_indexing_is_subscripted_not_looped(routes):
    u = _usage(routes, "nums = [3, 1, 4]\ni = 0\nwhile i < len(nums):\n    print(nums[i])\n    i += 1\n")
    assert u == {"nums": {"looped": 0, "subscripted": 1, "example": "nums[i]"}}


def test_syntax_error_gives_empty_usage(routes):
    assert _usage(routes, "def broken(:\n") == {}
