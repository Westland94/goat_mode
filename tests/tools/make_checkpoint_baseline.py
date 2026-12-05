"""Record what every lesson checkpoint reveals today, so tracer/engine changes can't silently change lesson answers.

    python3 -B tests/tools/make_checkpoint_baseline.py           # rewrite tests/fixtures/checkpoint_baseline.json
    python3 -B tests/tools/make_checkpoint_baseline.py --stdout  # print the baseline instead (the test uses this)

For every valid problem, each run below is traced (the worker's in-process runner) on the data that phase of
app.js uses, and each checkpoint is scored with engine.evaluate_checkpoint(cp, trace, None). Per checkpoint the
baseline keeps {id, reached, real, line, iteration}.

  draft             draft_code on p.data; the "draft" checkpoints + an end checkpoint (_end)
  fixed             fix.recommended on p.data; the "fixed" checkpoints + _end. Stands in for the learner's own
                    fix, and also covers the flow's assembled phase and dissect questions (both are end-of-run
                    reveals of fix.recommended on p.data)
  follow_up         fix.recommended on follow_up.data; follow_up.checkpoint (the learner's code is usually the fix)
  follow_up_fix     follow_up.recommended on follow_up.data; _end (the follow-up's expected output)
  block:<id>        a blocks-flow block's code on its own data ({} when it has none); its checkpoints

Not covered: cold/instinct runs (the learner's own code) and the stage stream.
Runs under PYTHONHASHSEED=0 (it re-runs itself if needed) so set reprs are stable.
"""
import json
import os
import subprocess
import sys

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.dirname(HERE)
FIXTURE = os.path.join(TESTS, "fixtures", "checkpoint_baseline.json")
FIELDS = ("id", "reached", "real", "line", "iteration")
END = {"id": "_end", "at": "end", "kind": "value"}


def _runs(p, data_of):
    main = data_of(p["data"])
    yield "draft", p["draft_code"], main, [c for c in p["checkpoints"] if c.get("phase") == "draft"] + [END]
    yield "fixed", p["fix"]["recommended"], main, [c for c in p["checkpoints"] if c.get("phase") == "fixed"] + [END]
    fu = p.get("follow_up") or {}
    if fu.get("data"):
        fu_data = data_of(fu["data"])
        if fu.get("checkpoint"):
            yield "follow_up", p["fix"]["recommended"], fu_data, [fu["checkpoint"]]
        if fu.get("recommended"):
            yield "follow_up_fix", fu["recommended"], fu_data, [END]
    for b in p.get("blocks") or []:
        if isinstance(b, dict) and b.get("code") and b.get("checkpoints"):
            yield f"block:{b.get('id')}", b["code"], data_of(b.get("data")), b["checkpoints"]


def build():
    sys.path.insert(0, TESTS)
    import goat_testlib as lib
    out = {}
    for pid, p in lib.valid_problems().items():
        runs = {}
        for name, code, data, cps in _runs(p, lib.problem_data):
            trace = lib.run_trace(code, data)
            runs[name] = [{k: lib.engine.evaluate_checkpoint(cp, trace, None)[k] for k in FIELDS} for cp in cps]
        out[pid] = runs
    return out


def generate_text():
    """The baseline as JSON text, made in a fresh process with PYTHONHASHSEED=0."""
    env = dict(os.environ, PYTHONHASHSEED="0", PYTHONDONTWRITEBYTECODE="1")
    proc = subprocess.run([sys.executable, "-B", os.path.abspath(__file__), "--stdout"],
                          capture_output=True, text=True, env=env, timeout=600)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr)
    return proc.stdout


def dumps(baseline):
    return json.dumps(baseline, indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def main():
    if "--stdout" in sys.argv:
        if os.environ.get("PYTHONHASHSEED") != "0":
            sys.stdout.write(generate_text())
            return
        sys.stdout.write(dumps(build()))
        return
    text = generate_text()
    os.makedirs(os.path.dirname(FIXTURE), exist_ok=True)
    with open(FIXTURE, "w", encoding="utf-8") as f:
        f.write(text)
    print(f"wrote {FIXTURE}: {len(json.loads(text))} problems")


if __name__ == "__main__":
    main()
