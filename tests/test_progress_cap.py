"""Progress keeps the most recent ATTEMPTS_KEEP attempts, every item, and the home page's card order."""
import copy
import datetime as dt

from goat_testlib import call_route, valid_problems


def _progress(routes, n_attempts, recent_only=None):
    """n_attempts attempts, three a day, as record_attempt leaves them: over 40 problems, except that the last
    recent_only attempts go to 10 of them only."""
    import engine
    pids = sorted(valid_problems())[:40]
    prog = {"attempts": [], "items": {}}
    day = dt.date(2025, 1, 1)
    for i in range(n_attempts):
        late = recent_only is not None and i >= n_attempts - recent_only
        pid = pids[(i * 7) % (10 if late else len(pids))]
        engine.record_attempt(prog, {"problem_id": pid, "mode": "teach", "hints_used": i % 3, "predictions": []},
                              day + dt.timedelta(days=i // 3))
    return prog


def _attempt(routes, prog, pid="001"):
    body = {"problem_id": pid, "mode": "teach", "hints_used": 0, "predictions": []}
    return call_route(routes, "/api/attempt", body, progress=prog, today="2026-06-01")


def test_attempts_are_capped_at_the_most_recent(routes):
    prog = _progress(routes, 400)
    out = _attempt(routes, copy.deepcopy(prog))
    stored = out["progress"]
    assert len(stored["attempts"]) == routes.ATTEMPTS_KEEP == 300
    assert stored["attempts"][:-1] == prog["attempts"][-299:]
    assert stored["attempts"][-1]["problem_id"] == "001" and stored["attempts"][-1]["date"] == "2026-06-01"
    assert set(stored["items"]) == set(prog["items"]) | {"001"}


def test_short_history_is_untouched(routes):
    prog = _progress(routes, 20)
    stored = _attempt(routes, copy.deepcopy(prog))["progress"]
    assert len(stored["attempts"]) == 21 and list(stored["items"]) == list(prog["items"])


def test_home_order_is_the_same_after_the_cap(routes, monkeypatch):
    # 40 problems; the last 300 attempts only reach some of them, the rest must keep their latest-attempt order
    prog = _progress(routes, 1000, recent_only=400)
    full = copy.deepcopy(prog)
    full_after = _attempt(routes, full)["progress"]
    # the same attempt with no cap
    monkeypatch.setattr(routes, "ATTEMPTS_KEEP", 10 ** 9)
    uncapped = _attempt(routes, copy.deepcopy(prog))["progress"]
    assert len(full_after["attempts"]) == 300 and len(uncapped["attempts"]) == 1001
    assert len({a["problem_id"] for a in full_after["attempts"]}) < len(full_after["items"])   # some fell off
    home = lambda p: [c["problem_id"] for c in call_route(routes, "/api/home", method="GET", progress=p)["json"]["items"]]
    assert home(full_after) == home(uncapped)
