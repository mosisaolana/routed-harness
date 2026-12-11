#!/usr/bin/env python3
"""Turn one Harbor job folder into graded evidence for this repository.

For every trial in jobs/<job>/:
  - classify the outcome: pass, fail, provider_error (the run ended on a
    provider error, so it says nothing about the model), or harness_error
    (Harbor raised an exception, e.g. a setup timeout);
  - copy the plugin's decision records to traces/<config>/<job>/<task>.jsonl, adding
    the task outcome to every record and a final task_outcome record;
  - write runs/<config>/<job>/summary.csv and summary.json (one row per trial).

Before anything is written it scans the whole job folder for the VALUES of the
key variables set in your shell (never prints them). If one is found it stops.

Usage:
  python3 scripts/collect_job.py jobs/2026-12-10__09-00-00 --config A
  python3 scripts/collect_job.py jobs/... --config D --dry-run
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import statistics
import sys
from pathlib import Path

KEY_VARS_DEFAULT = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
PROVIDER_ERROR_TEXT = re.compile(r"high demand|RESOURCE_EXHAUSTED|\b429\b|\b503\b|overloaded|rate limit|UNAVAILABLE", re.I)


def read_jsonl(p: Path) -> list[dict]:
    out = []
    if not p.is_file():
        return out
    for line in p.read_text(errors="replace").splitlines():
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return out


def scan_for_keys(root: Path, names: list[str]) -> list[str]:
    values = {n: os.environ[n] for n in names if len(os.environ.get(n, "")) >= 12}
    hits = []
    if not values:
        return hits
    for f in root.rglob("*"):
        if not f.is_file() or f.stat().st_size > 200_000_000:
            continue
        try:
            data = f.read_bytes()
        except OSError:
            continue
        for n, v in values.items():
            if v.encode() in data:
                hits.append(f"{n} found in {f}")
    return hits


def last_assistant(session_dir: Path) -> dict | None:
    files = sorted(session_dir.glob("*.jsonl"), key=lambda p: p.stat().st_mtime) if session_dir.is_dir() else []
    last = None
    for f in files:
        for e in read_jsonl(f):
            m = e.get("message") if e.get("type") == "message" else None
            if isinstance(m, dict) and m.get("role") == "assistant":
                last = m
    return last


def classify(result: dict, agent_dir: Path) -> tuple[str, str]:
    exc = result.get("exception_info") or {}
    rewards = (result.get("verifier_result") or {}).get("rewards") or {}
    reward = rewards.get("reward")
    last = last_assistant(agent_dir / "pi" / "sessions")
    if last and last.get("stopReason") == "error":
        msg = str(last.get("errorMessage", ""))[:160]
        if PROVIDER_ERROR_TEXT.search(msg) or not msg:
            return "provider_error", f"run ended on provider error: {msg}"
        return "provider_error", f"run ended on model API error (check): {msg}"
    if exc:
        return "harness_error", f"{exc.get('exception_type')}: {str(exc.get('exception_message', ''))[:160]}"
    if reward is None:
        return "harness_error", "no verifier reward"
    return ("pass" if float(reward) >= 1.0 else "fail"), f"reward {reward}"


def seconds(timing: dict | None) -> float | None:
    from datetime import datetime

    if not timing or not timing.get("started_at") or not timing.get("finished_at"):
        return None
    f = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
    return (f(timing["finished_at"]) - f(timing["started_at"])).total_seconds()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("job_dir", type=Path)
    ap.add_argument("--config", required=True, help="configuration label, e.g. A, B, D")
    ap.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    ap.add_argument("--key-env", nargs="*", default=KEY_VARS_DEFAULT)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    hits = scan_for_keys(a.job_dir, a.key_env)
    if hits:
        print("STOP: a key value was found in the job folder. Nothing was copied.", file=sys.stderr)
        for h in hits:
            print("  " + h.split(" found in ")[0] + " found in " + h.split(" found in ")[1], file=sys.stderr)
        return 2
    checked = [n for n in a.key_env if len(os.environ.get(n, "")) >= 12]
    print(f"key check: clean (values checked: {', '.join(checked) or 'none set in this shell'})")

    rows = []
    for rf in sorted(a.job_dir.glob("*/result.json")):
        trial = rf.parent
        result = json.loads(rf.read_text())
        agent_dir = trial / "agent"
        cls, why = classify(result, agent_dir)
        task = result.get("task_name", trial.name)
        recs = read_jsonl(agent_dir / "router" / "decisions.jsonl")
        decisions = [r for r in recs if r.get("type") == "decision"]
        receipts = [r for r in recs if r.get("type") == "receipt"]
        receipt = receipts[-1] if receipts else {}
        # Latency per call: plugin "call" records (every configuration since plugin 0.3.0), minus
        # the pacer's wait, because Pi's call timer starts before the plugin's request hook.
        calls = [r for r in recs if r.get("type") == "call" and r.get("stop_reason") not in ("error", "aborted") and r.get("duration_ms")]
        durs = [max(0.0, (r["duration_ms"] - (r.get("pace_wait_ms") or 0)) / 1000) for r in calls]
        pace_wait_s = round(sum((r.get("pace_wait_ms") or 0) for r in recs if r.get("type") == "call") / 1000, 1)
        if not durs:
            durs = [r["outcome"]["duration_ms"] / 1000 for r in decisions if isinstance(r.get("outcome"), dict) and r["outcome"].get("duration_ms")]
        if not durs:  # older runs: take call latency from Pi's session
            for f in (agent_dir / "pi" / "sessions").glob("*.jsonl"):
                for e in read_jsonl(f):
                    m = e.get("message") if e.get("type") == "message" else None
                    if isinstance(m, dict) and m.get("role") == "assistant" and m.get("durationMs"):
                        durs.append(m["durationMs"] / 1000)
        ar = result.get("agent_result") or {}
        rewards = (result.get("verifier_result") or {}).get("rewards") or {}
        outcome = {"task": task, "classification": cls, "reward": rewards.get("reward"), "why": why, "job": a.job_dir.name, "trial": trial.name, "config": a.config}
        row = {
            "task": task,
            "classification": cls,
            "reward": rewards.get("reward"),
            "why": why,
            "cost_usd_receipt": receipt.get("total_cost_usd", receipt.get("cost_usd")),
            "cost_usd_parent_only": receipt.get("cost_usd"),
            "subtasks": (receipt.get("subtasks") or {}).get("count", 0),
            "switch_attempts": json.dumps(receipt.get("switch_attempts", {})),
            "cost_usd_harbor": ar.get("cost_usd"),
            "pinned_cost_usd_estimate": receipt.get("pinned_cost_usd_estimate"),
            "calls": receipt.get("calls", len(durs) or None),
            "switches": receipt.get("switches", sum(1 for d in decisions if d.get("switched"))),
            "provider_errors": receipt.get("provider_errors"),
            "cache_hit_rate": receipt.get("cache_hit_rate"),
            "input_tokens": ar.get("n_input_tokens"),
            "cache_tokens": ar.get("n_cache_tokens"),
            "output_tokens": ar.get("n_output_tokens"),
            "call_latency_median_s": round(statistics.median(durs), 3) if durs else None,
            "call_latency_p90_s": round(statistics.quantiles(durs, n=10)[-1], 3) if len(durs) >= 2 else (durs[0] if durs else None),
            "agent_seconds": seconds(result.get("agent_execution")),
            "model_mix": json.dumps(receipt.get("model_mix", {})),
            "decision_records": len(decisions),
            "call_latencies_s": json.dumps([round(x, 3) for x in durs]),
            "pace_wait_s": pace_wait_s,
            "trial": trial.name,
        }
        rows.append(row)
        if not a.dry_run and recs:
            # one folder per job, so two jobs on the same task never overwrite each other
            out = a.repo / "traces" / a.config / a.job_dir.name / f"{task.replace('/', '__')}.jsonl"
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("w") as fh:
                for r in recs:
                    if r.get("type") == "decision":
                        r = {**r, "task_outcome": outcome}
                    fh.write(json.dumps(r) + "\n")
                fh.write(json.dumps({"type": "task_outcome", **outcome}) + "\n")

    if not rows:
        print("no trials with result.json found", file=sys.stderr)
        return 1
    counts = {c: sum(1 for r in rows if r["classification"] == c) for c in ["pass", "fail", "provider_error", "harness_error"]}
    graded = counts["pass"] + counts["fail"]
    print(f"{a.config} {a.job_dir.name}: {len(rows)} trials | " + ", ".join(f"{k} {v}" for k, v in counts.items()) + f" | pass rate on graded trials: {counts['pass']}/{graded}")
    for r in rows:
        print(f"  {r['classification']:<14} {r['task']:<50} calls={r['calls']} switches={r['switches']} cost={r['cost_usd_receipt']} | {r['why'][:70]}")
    if a.dry_run:
        print("dry run: nothing written")
        return 0
    rd = a.repo / "runs" / a.config / a.job_dir.name
    rd.mkdir(parents=True, exist_ok=True)
    with (rd / "summary.csv").open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    (rd / "summary.json").write_text(json.dumps({"config": a.config, "job": a.job_dir.name, "counts": counts, "trials": rows}, indent=2) + "\n")
    for rf in a.job_dir.glob("*/result.json"):
        dst = rd / "trials" / rf.parent.name
        dst.mkdir(parents=True, exist_ok=True)
        (dst / "result.json").write_text(rf.read_text())
    print(f"wrote {rd}/summary.csv, summary.json, trials/*/result.json and traces/{a.config}/{a.job_dir.name}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
