"""The graph device's frontier (routes._frontier), returned with /api/scratch-trace: the container a current-node
variable is popped from — a queue (popleft / pop(0)), a stack (pop()) or a heap (heappop) — with its pop and push
lines. Found from the code's shape only: renamed containers are found the same way."""
import re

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

BFS_TUPLE = GRAPH + """from collections import deque
seen = {'A'}
q = deque([('A', 0)])
dist = {}
while q:
    node, d = q.popleft()
    dist[node] = d
    for nxt in graph[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append((nxt, d + 1))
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

LIST_QUEUE = GRAPH + """seen = {'A'}
q = ['A']
while q:
    node = q.pop(0)
    for nxt in graph[node]:
        if nxt not in seen:
            seen.add(nxt)
            q.append(nxt)
"""

DFS_REC = GRAPH + """seen = set()
def dfs(node):
    seen.add(node)
    for nxt in graph[node]:
        if nxt not in seen:
            dfs(nxt)
dfs('A')
"""


def _frontier(routes, code, structure="graph", runs=True):
    res = call_route(routes, "/api/scratch-trace", {"code": code, "structure": structure})
    assert res["status"] == 200
    assert not runs or not res["json"].get("error"), res["json"].get("error")
    return res["json"]["frontier"]


def test_bfs_deque_is_a_queue(routes):
    assert _frontier(routes, BFS) == [{"var": "q", "kind": "queue", "pop_lines": [6], "push_lines": [10]}]


def test_bfs_tuple_unpacking_is_a_queue(routes):
    assert _frontier(routes, BFS_TUPLE) == [{"var": "q", "kind": "queue", "pop_lines": [7], "push_lines": [12]}]


def test_stack_dfs_is_a_stack(routes):
    assert _frontier(routes, DFS_STACK) == [{"var": "stack", "kind": "stack", "pop_lines": [5], "push_lines": [10]}]


def test_pop_zero_list_is_a_queue(routes):
    assert _frontier(routes, LIST_QUEUE) == [{"var": "q", "kind": "queue", "pop_lines": [5], "push_lines": [9]}]


def test_recursive_dfs_has_no_frontier(routes):
    assert _frontier(routes, DFS_REC) == []


def test_names_do_not_matter(routes):
    todo = re.sub(r"\bq\b", "todo", BFS)
    assert _frontier(routes, todo) == [{"var": "todo", "kind": "queue", "pop_lines": [6], "push_lines": [10]}]
    work = DFS_STACK.replace("stack", "work")
    assert _frontier(routes, work) == [{"var": "work", "kind": "stack", "pop_lines": [5], "push_lines": [10]}]
    # a container called `queue` used as a stack is a stack; one called `stack` used with popleft is a queue
    swapped = re.sub(r"\bq\b", "stack", BFS)
    assert _frontier(routes, swapped)[0]["kind"] == "queue"
    assert _frontier(routes, DFS_STACK.replace("stack", "queue"))[0]["kind"] == "stack"


def test_only_pops_into_a_current_node(routes):
    # a pop that doesn't feed an index user of the structure (here `out`, never graph[out]) is not a frontier
    code = GRAPH + "xs = ['A']\nout = xs.pop()\nnode = 'A'\nprint(graph[node])\n"
    assert _frontier(routes, code) == []


def test_heappop_is_a_heap_and_index_pop(routes):
    code = GRAPH + """import heapq
pq = [(0, 'A')]
seen = set()
while pq:
    d, node = heapq.heappop(pq)
    if node in seen:
        continue
    seen.add(node)
    for nxt in graph[node]:
        heapq.heappush(pq, (d + 1, nxt))
"""
    assert _frontier(routes, code) == [{"var": "pq", "kind": "heap", "pop_lines": [6], "push_lines": [11]}]
    idx = BFS_TUPLE.replace("node, d = q.popleft()", "node = q.popleft()[0]\n    d = 0")
    assert _frontier(routes, idx)[0]["kind"] == "queue"


def test_syntax_error_gives_no_frontier(routes):
    assert _frontier(routes, "while q:\n    node = q.popleft(\n", runs=False) == []
