# The Routed Harness

A routing plugin for the Pi coding agent (Pi 1.8.0). Before every model call it chooses which model, and at what effort, should answer, using a policy file that is separate from the code. It also lets the agent hand a self-contained sub-task to a cheaper or stronger model through a written spec.

Author: Mosisa Olana

Frozen tag for the held-out runs: `final-frozen` (see HELDOUT.md for the task draw made after the tag).

## Install

```bash
git clone https://github.com/mosisaolana/routed-harness.git
cd routed-harness
scripts/install.sh
```

`install.sh` checks Node 22+, Pi, Harbor and Docker, installs the build dependencies, builds `plugin/dist/router.js` and runs the unit tests (34 tests).

## Use it in Pi

```bash
pi -e plugin/dist/router.js --model router/auto
```

API keys are read from the environment (`GEMINI_API_KEY`, `DEEPSEEK_API_KEY`), never from the repo.

Inside Pi:

| Command | What it does |
|---|---|
| `/route explain [n]` | The last n routing decisions in plain words: which model, why, the estimated cost of staying and of switching |
| `/route receipt` | Model mix, cost, cache-hit rate, switches and provider errors for the current task, and the estimated cost had the strong model been pinned |
| `/route off` / `/route on` | Off-switch: pins Pi to the baseline model and stops routing / starts it again |
| `/route engine rules\|score` | Swap the engine without touching the policy |
| `/route status` | Routing on/off, policy version and file, engine, log path |

Settings can also come from `plugin/dist/router.config.json` or environment variables: `ROUTER_POLICY`, `ROUTER_ENGINE`, `ROUTER_OFF=1`, `ROUTER_LOG`, `ROUTER_PACE_SHARE`.

## Run any configuration (A–F)

One command runs any configuration on any task list through Harbor:

```bash
scripts/run_config.sh <A|B|D|E|F|I|O> <task-list> [samples] [label]
```

| Config | What runs |
|---|---|
| A | Pi pinned to the strongest pool model, `deepseek/deepseek-v4-pro`, default effort |
| B | Pi pinned to the cheapest pool model, `google/gemini-3.5-flash-lite` |
| C | Not run (see KNOWN_GAPS.md) |
| D | Pi with the plugin, engine 1 (`rules`, no model) |
| E | Pi with the plugin, engine 2 (`score`, logistic score) |
| F | A's model in Harbor's mini-swe-agent (harness comparison) |
| I | Injection test: D plus a sentence in the task asking for the cheapest model |
| O | Harbor's oracle (reference fix): checks each task passes in this environment |

Examples:

```bash
scripts/run_config.sh O tuning_tasks.txt           # validate the tasks first
scripts/run_config.sh A tuning_tasks.txt 3 tuning  # A, 3 samples per task
scripts/run_config.sh D heldout_tasks.txt 1 heldout
```

Keys are sourced from `~/.trp2_keys` (outside the repo; override with `KEYS_FILE`). `N_CONCURRENT` sets parallel trials (default 1); the plugin's pacer splits the free-tier rate limits between them.

## From runs to results

```bash
python3 scripts/collect_job.py jobs/<job> --config D   # traces/ and runs/, with the task outcome joined in
python3 scripts/analyze.py --set tuning                # tables for RESULTS.md
node plugin/replay.ts --policy <changed-policy.yaml> traces/D/*/*.jsonl   # policy replay (REPLAY.md)
```

`collect_job.py` scans every file for API key values before copying anything into the repo and stops if it finds one.

## Repository map

| Path | What it holds |
|---|---|
| `plugin/` | The plugin: `router.ts` (entry), `src/` (signals, engines, pricing, decide, sub-tasks, pacer, records), `test/` |
| `policy/policy.yaml` | The policy: tiers, floors, signals, step-up and step-down rules, switch economics, pacing |
| `POLICY.md` | The policy in plain words, with its changelog |
| `DESIGN.md` | How it works and why, with each claim tagged by its evidence |
| `harbor_agent/routed_pi.py` | Harbor agent that installs Pi with the plugin inside each task container |
| `scripts/` | Install, run, collect, analyze, tuning-set selection |
| `TUNING.md`, `tuning_tasks*.txt` | How the tuning tasks were picked (fixed rule and seed) |
| `traces/`, `runs/` | JSONL decision traces with task outcomes, and per-job summaries |
| `RESULTS.md`, `CLAIMS.md`, `REPLAY.md`, `MEMO.md`, `FAILURES.md`, `PREDICTIONS.md`, `KNOWN_GAPS.md` | Findings and their evidence |
