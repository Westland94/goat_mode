"""The graph device's static walk roles (routes._walk_roles), returned with /api/scratch-trace: the neighbour loops'
lines (a step on `line` then `body` is one neighbour check), function entry lines (call arrivals) and `continue`
lines (a pop followed by one, with nothing changed in between, was rejected)."""
from goat_testlib import call_route

GRAPH = "graph = {'A': ['B', 'C'], 'B': ['D'], 'C': ['D', 'E'], 'D': ['F'], 'E': ['F'], 'F': []}\n"

BFS = GRAPH + """from collections import deque
seen = {'A'}
q = deque(['A'])
while q:
    node = q.popleft()
    for nxt in graph[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append(nxt)
"""

DFS_REC = GRAPH + """seen = set()
def dfs(node):
    seen.add(node)
    for nxt in sorted(graph[node]):
        if nxt not in seen:
            dfs(nxt)
dfs('A')
"""

DFS_STACK = GRAPH + """seen = set()
stack = ['A']
while stack:
    node = stack.pop()
    if node in seen:
        continue
    seen.add(node)
    for nxt in graph[node]:
        stack.append(nxt)
"""


def _roles(routes, code, structure="graph"):
    res = call_route(routes, "/api/scratch-trace", {"code": code, "structure": structure})
    assert res["status"] == 200
    return res["json"]


def test_bfs_loop_lines(routes):
    out = _roles(routes, BFS)
    assert out["loop_users"] == ["nxt"]
    assert out["loop_lines"] == [{"line": 7, "body": 8, "var": "nxt"}]
    assert out["entry_lines"] == [] and out["continue_lines"] == []


def test_recursive_dfs_entry_and_wrapped_iterable(routes):
    out = _roles(routes, DFS_REC)
    assert out["loop_lines"] == [{"line": 5, "body": 6, "var": "nxt"}]   # sorted(graph[node]) still counts
    assert out["entry_lines"] == [4] and out["continue_lines"] == []


def test_stack_dfs_continue_lines(routes):
    out = _roles(routes, DFS_STACK)
    assert out["loop_lines"] == [{"line": 9, "body": 10, "var": "nxt"}]
    assert out["continue_lines"] == [7]


def test_only_loops_over_the_structure(routes):
    code = "g = {1: [2]}\nfor x in range(3):\n    continue\nfor y in g[1]:\n    pass\n"
    out = _roles(routes, code, structure="g")
    assert out["loop_lines"] == [{"line": 4, "body": 5, "var": "y"}]
    assert out["continue_lines"] == [3]
    assert _roles(routes, code, structure="other")["loop_lines"] == []


def test_syntax_error_gives_empty_roles(routes):
    out = _roles(routes, "for x in graph[:\n")
    assert out["loop_lines"] == [] and out["continue_lines"] == [] and out["entry_lines"] == []


def test_loop_line_then_body_line_is_one_neighbour_check(routes):
    # the contract the page relies on: every binding of nxt, the same value twice in a row included (D from B then
    # D from C), and never the loop's exit step
    out = _roles(routes, BFS)
    loop, steps = out["loop_lines"][0], out["steps"]
    checks = [(s["after"]["node"], s["after"][loop["var"]]) for s, nx in zip(steps, steps[1:])
              if s["line"] == loop["line"] and nx["line"] == loop["body"]]
    assert checks == [("'A'", "'B'"), ("'A'", "'C'"), ("'B'", "'D'"), ("'C'", "'D'"), ("'C'", "'E'"),
                      ("'D'", "'F'"), ("'E'", "'F'")]


def test_rejected_pop_reaches_continue_with_nothing_changed(routes):
    out = _roles(routes, DFS_STACK)
    steps, cont = out["steps"], set(out["continue_lines"])
    rejected = [steps[i - 2]["after"]["node"] for i, s in enumerate(steps) if s["line"] in cont]
    assert rejected == ["'F'", "'D'"]
    for i, s in enumerate(steps):
        if s["line"] in cont:
            assert steps[i - 1]["before"] == steps[i - 1]["after"] and s["before"] == s["after"]
