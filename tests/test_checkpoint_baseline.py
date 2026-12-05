"""Guard: what each lesson checkpoint reveals must not change unless the baseline is regenerated on purpose.

If this fails after an intended change, look at the diff, then run
    python3 -B tests/tools/make_checkpoint_baseline.py
and commit the new tests/fixtures/checkpoint_baseline.json with the change.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "tools"))
import make_checkpoint_baseline as mcb  # noqa: E402

sys.path.remove(os.path.join(HERE, "tools"))


def _diff(old, new):
    lines = []
    for pid in sorted(set(old) | set(new)):
        if pid not in new:
            lines.append(f"{pid}: problem missing now")
            continue
        if pid not in old:
            lines.append(f"{pid}: new problem (not in the baseline)")
            continue
        for run in sorted(set(old[pid]) | set(new[pid])):
            a, b = old[pid].get(run), new[pid].get(run)
            if a is None or b is None:
                lines.append(f"{pid} {run}: run {'added' if a is None else 'removed'}")
                continue
            a_by, b_by = {c["id"]: c for c in a}, {c["id"]: c for c in b}
            for cid in list(a_by) + [c for c in b_by if c not in a_by]:
                ca, cb = a_by.get(cid), b_by.get(cid)
                if ca is None or cb is None:
                    lines.append(f"{pid} {run} {cid}: checkpoint {'added' if ca is None else 'removed'}")
                    continue
                for field in mcb.FIELDS:
                    if ca.get(field) != cb.get(field):
                        lines.append(f"{pid} {run} {cid} {field}: {ca.get(field)!r} -> {cb.get(field)!r}")
    return lines


def test_checkpoint_answers_unchanged():
    with open(mcb.FIXTURE, encoding="utf-8") as f:
        old = json.load(f)
    new = json.loads(mcb.generate_text())
    changes = _diff(old, new)
    assert not changes, f"{len(changes)} checkpoint answer(s) changed:\n" + "\n".join(changes[:200])
