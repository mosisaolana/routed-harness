#!/usr/bin/env python3
"""Check the plugin's cost estimates against what the provider reported.

For every routed call decision in the given traces, compare the estimate the plugin
logged BEFORE the call (estimates_by_tier[chosen tier]: stay_next_call_usd, or
switch_next_call_usd when the model or effort changed) with the cost computed from the
usage the provider reported AFTER it (outcome.usage x the catalog prices copied into
the same record).

    python3 scripts/switch_check.py traces/D/<job>/*.jsonl [--examples N] [--json out.json]

Prints, per kind of decision (stay, effort change, model change), how far the estimate
was from the reported cost, and lists every model switch with prefix size, cache state,
estimated vs reported cached tokens, and estimated vs reported cost. Then works out,
from the same catalog prices, after how many calls a switch to the other model pays for
the cache it loses.

Reads traces only; changes nothing.
"""
import argparse
import json
import statistics as st
import sys
from pathlib import Path


def load(paths):
    for p in paths:
        for line in Path(p).read_text().splitlines():
            if not line.strip():
                continue
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if r.get("type") == "decision" and r.get("level", "call") == "call":
                yield p, r


def pct(a, b):
    return None if not b else (a - b) / b * 100


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("traces", nargs="+")
    ap.add_argument("--json", default=None)
    a = ap.parse_args()

    rows = []
    for path, r in load(a.traces):
        o = r.get("outcome") or {}
        u = o.get("usage")
        chosen = (r.get("chosen") or {}).get("tier")
        est = (r.get("estimates_by_tier") or {}).get(chosen)
        if not u or not est or o.get("error"):
            continue
        kind = r.get("change_kind") or ("model" if r.get("switched") else "none")
        predicted = est["stay_next_call_usd"] if kind == "none" else est["switch_next_call_usd"]
        reported = o.get("cost_usd")
        if reported is None:
            continue
        prefix_rep = (u.get("input") or 0) + (u.get("cache_read") or 0) + (u.get("cache_write") or 0)
        rows.append({
            "trace": Path(path).name, "call": r.get("call"), "kind": kind,
            "from": (r.get("current") or {}).get("model"), "to": (r.get("chosen") or {}).get("model"),
            "cache_warm": (r.get("cache") or {}).get("warm"), "keeps_cache_assumed": est.get("keeps_cache_assumed"),
            "prefix_est": est.get("prefix_tokens"), "prefix_reported": prefix_rep,
            "cached_reported": u.get("cache_read") or 0,
            "out_est": est.get("output_tokens_per_call"), "out_reported": u.get("output") or 0,
            "predicted_usd": predicted, "reported_usd": reported,
            "prices": (r.get("stay_switch_prices") or {}),
        })

    if not rows:
        print("no decisions with both an estimate and reported usage")
        return 1

    print(f"{len(rows)} call decisions with an estimate before and provider-reported usage after\n")
    print("| Decision kind | n | Median reported / estimated cost | Middle half (IQR) | Median prefix error | Sum estimated | Sum reported |")
    print("|---|---|---|---|---|---|---|")
    for kind in ("none", "effort", "model"):
        rs = [x for x in rows if x["kind"] == kind and x["predicted_usd"]]
        if not rs:
            continue
        ratios = sorted(x["reported_usd"] / x["predicted_usd"] for x in rs)
        q = st.quantiles(ratios, n=4) if len(ratios) >= 4 else [ratios[0], st.median(ratios), ratios[-1]]
        perr = st.median(pct(x["prefix_reported"], x["prefix_est"]) for x in rs if x["prefix_est"])
        label = {"none": "stay (same model, same effort)", "effort": "effort change (same model)", "model": "model switch"}[kind]
        print(f"| {label} | {len(rs)} | {st.median(ratios):.2f}x | {q[0]:.2f}x to {q[-1]:.2f}x | {perr:+.0f}% | ${sum(x['predicted_usd'] for x in rs):.4f} | ${sum(x['reported_usd'] for x in rs):.4f} |")

    sw = [x for x in rows if x["kind"] == "model"]
    if sw:
        print("\nEvery model switch (first call on the new model):\n")
        print("| Trace | Call | From -> to | Cache assumed | Prefix est / reported | Cached tokens reported | Est. cost | Reported cost |")
        print("|---|---|---|---|---|---|---|---|")
        for x in sw:
            ft = f"{(x['from'] or '').split('/')[-1]} -> {(x['to'] or '').split('/')[-1]}"
            ca = "kept" if x["keeps_cache_assumed"] else "lost"
            print(f"| {x['trace'][:40]} | {x['call']} | {ft} | {ca} | {x['prefix_est']} / {x['prefix_reported']} | {x['cached_reported']} | ${x['predicted_usd']:.5f} | ${x['reported_usd']:.5f} |")

    # When does a switch pay? Use the catalog prices recorded in the traces.
    pr = next((x["prices"] for x in sw if x["prices"].get("current") and x["prices"].get("chosen")), None)
    if pr:
        cheap, strong = pr["current"], pr["chosen"]
        out = st.median(x["out_reported"] for x in rows) or 0
        print("\nWhen a switch pays (catalog prices from the traces, per 1M tokens; output per call = median reported, "
              f"{out:.0f} tokens):\n")
        print("| Prefix tokens | Warm call on strong | Warm call on cheap | Saving per call (strong -> cheap) | One-off cost of the cold first call on cheap | Calls to pay back |")
        print("|---|---|---|---|---|---|")
        for prefix in (5_000, 20_000, 50_000, 100_000):
            warm_s = (prefix * strong["cacheRead"] + out * strong["output"]) / 1e6
            warm_c = (prefix * cheap["cacheRead"] + out * cheap["output"]) / 1e6
            cold_c = (prefix * (cheap["input"] + cheap.get("cacheWrite", 0)) + out * cheap["output"]) / 1e6
            saving = warm_s - warm_c
            extra = cold_c - warm_c
            payback = extra / saving if saving > 0 else float("inf")
            print(f"| {prefix:,} | ${warm_s:.5f} | ${warm_c:.5f} | ${saving:.5f} | ${extra:.5f} | {payback:.1f} |")
        print("\nA step DOWN to the cheap model pays only if the task continues for more calls than the last column; "
              "a step UP is never a saving (it is made for the task's sake), and its price is the strong model's cold first call.")

    if a.json:
        Path(a.json).write_text(json.dumps(rows, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
