# Tuning set

Committed Thu 10 Dec 2026, before any tuning run. Tuning happens only on these tasks. Author: Mosisa Olana.

## Source

- Harbor dataset `swe-rebench/swe-rebench-leaderboard` (860 tasks), downloaded 10 Dec 2026 with Harbor 0.28.0.
- Creation dates and monthly windows from the dataset's Hugging Face monthly splits (`nebius/SWE-rebench-leaderboard`, splits 2025_01 to 2026_03), saved in `data/swe_rebench_dates.json`.
- Every task in that dataset has the same labels (difficulty "medium", category "debugging"), so the labels could not guide the choice.

## Rule (fixed before sampling)

Code: `scripts/select_tuning.py`; anyone can rerun it on the files in `data/` and get the same list.

1. Windows 2026_01, 2026_02 and 2026_03: the newest windows older than the held-out window (15 May to 1 July 2026), so the closest in time to it.
2. Repositories with large scientific or ML stacks excluded (slow builds and test suites on a machine with 7.9 GB of RAM, 6 GB given to WSL); the list is in the script.
3. Task description between 300 and 3,000 characters.
4. At most one task per repository.
5. Shuffle with seed 20261210; take the first 12. The first 10 are the tasks for configuration F.

Eligible tasks after steps 1 to 3: 125.

## The 12 tasks

| # | Task | Repository | Window | Created | Description (chars) | In F |
|---|---|---|---|---|---|---|
| 1 | `swe-rebench/sigstore__sigstore-python-1652` | sigstore/sigstore-python | 2026_01 | 2026-01-12 | 899 | yes |
| 2 | `swe-rebench/researchobject__ro-crate-py-248` | ResearchObject/ro-crate-py | 2026_01 | 2026-01-19 | 1367 | yes |
| 3 | `swe-rebench/open-telemetry__opentelemetry-python-4891` | open-telemetry/opentelemetry-python | 2026_02 | 2026-02-01 | 1452 | yes |
| 4 | `swe-rebench/aws__bedrock-agentcore-sdk-python-279_interface` | aws/bedrock-agentcore-sdk-python | 2026_02 | 2026-02-23 | 2024 | yes |
| 5 | `swe-rebench/line__line-bot-sdk-python-981_interface` | line/line-bot-sdk-python | 2026_03 | 2026-04-01 | 2198 | yes |
| 6 | `swe-rebench/modelcontextprotocol__python-sdk-1864` | modelcontextprotocol/python-sdk | 2026_01 | 2026-01-15 | 1666 | yes |
| 7 | `swe-rebench/olofk__fusesoc-776_interface` | olofk/fusesoc | 2026_03 | 2026-05-07 | 1990 | yes |
| 8 | `swe-rebench/tox-dev__tox-3683` | tox-dev/tox | 2026_02 | 2026-02-13 | 1664 | yes |
| 9 | `swe-rebench/tox-dev__sphinx-autodoc-typehints-607` | tox-dev/sphinx-autodoc-typehints | 2026_02 | 2026-02-17 | 1796 | yes |
| 10 | `swe-rebench/scipp__plopp-513` | scipp/plopp | 2026_01 | 2026-01-22 | 781 | yes |
| 11 | `swe-rebench/oemof__tespy-921` | oemof/tespy | 2026_03 | 2026-03-26 | 1133 |  |
| 12 | `swe-rebench/gammapy__gammapy-6409` | gammapy/gammapy | 2026_02 | 2026-02-18 | 906 |  |

Lists for Harbor: `tuning_tasks.txt` (12) and `tuning_tasks_F.txt` (10).

## Checks

- No overlap with the July 2026 snapshot `ibragim-badertdinov/swe-rebench-07-2026` (111 tasks, the likely held-out pool): no shared task and no shared repository (`data/swe_rebench_july_tasks.txt`).
- Two tasks (line-bot-sdk, created 1 Apr 2026; fusesoc, created 7 May 2026) are close to the start of the held-out window but are in older windows and not in the July set.

## Deviation from the brief

The brief asks for about 20 tuning tasks. This set has 12, because of run time and free-tier limits: one trial at a time (7.9 GB of RAM), 10 to 18 minutes per trial, and A and the best configuration run 3 times per task. The cost is a larger smallest-detectable drop; RESULTS.md states it. Also listed in KNOWN_GAPS.md.
- gammapy (#12) is an astronomy library that may build slowly. It was kept, because swapping it after seeing the draw would be hand-picking.
