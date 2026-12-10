#!/usr/bin/env python3
"""Select the tuning set by a fixed rule, so it can be reproduced and was not hand-picked.

Inputs (made on 10 Dec 2026 from Harbor's swe-rebench/swe-rebench-leaderboard and
the dataset's Hugging Face monthly splits): swe_rebench_tasks.json, swe_rebench_dates.json.

Rule:
  1. Windows 2026_01, 2026_02, 2026_03: the newest windows older than the held-out
     window (15 May to 1 Jul 2026), so the closest in time to it.
  2. Exclude repositories with large scientific or ML stacks (slow image builds and
     test suites on a 6 GB machine): list below, decided before sampling.
  3. Task description between 300 and 3,000 characters.
  4. At most one task per repository.
  5. Shuffle with seed 20261210 and take the first N (default 12).
     The first 10 of the list are also the tasks for configuration F.
"""
import json, random, sys

HEAVY = {
    "pandas-dev/pandas", "keras-team/keras", "scipy/scipy", "scikit-learn/scikit-learn",
    "astropy/astropy", "huggingface/transformers", "newton-physics/newton", "unit8co/darts",
    "docling-project/docling", "marimo-team/marimo", "GenericMappingTools/pygmt", "NCAR/geocat-comp",
    "raullenchai/Rapid-MLX", "Avaiga/taipy", "apache/iceberg-python", "astronomy-commons/hats",
    "astronomy-commons/lsdb", "CAREamics/careamics", "opsmill/infrahub", "Azure-Samples/azure-search-openai-demo",
    "PennyLaneAI/pennylane", "pydata/xarray", "matplotlib/matplotlib", "sympy/sympy", "dask/dask",
    "pytorch/pytorch", "Lightning-AI/pytorch-lightning", "vprusso/toqito", "idaholab/MontePy",
}
WINDOWS = ("2026_01", "2026_02", "2026_03")
SEED = 20261210

def main(tasks_path, dates_path, n=12):
    tasks = json.load(open(tasks_path))
    dates = json.load(open(dates_path))
    win = {}
    for k, rows in dates.items():
        if k.endswith("/test"):
            continue
        for r in rows:
            win[r["instance_id"]] = (k.split("/")[1], r["repo"], r["created_at"])
    pool = []
    for t, info in sorted(tasks.items()):
        w, repo, ca = win[t]
        chars = info.get("instruction_chars", 0)
        if w in WINDOWS and repo not in HEAVY and 300 <= chars <= 3000:
            pool.append((t, repo, w, ca, chars))
    rng = random.Random(SEED)
    rng.shuffle(pool)
    seen, pick = set(), []
    for row in pool:
        if row[1] in seen:
            continue
        seen.add(row[1])
        pick.append(row)
        if len(pick) == n:
            break
    return pool, pick

if __name__ == "__main__":
    tp, dp = sys.argv[1], sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 12
    pool, pick = main(tp, dp, n)
    print(f"eligible tasks: {len(pool)}; picked {len(pick)}")
    for i, (t, repo, w, ca, chars) in enumerate(pick, 1):
        print(f"{i:2d}  swe-rebench/{t:<50} {w}  {ca[:10]}  {chars:5d} chars  {'F' if i <= 10 else ''}")
