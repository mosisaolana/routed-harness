# The Routed Harness

A routing plugin for the Pi coding agent (Pi 1.8.0). Before every model call it chooses which model, and at what effort, should answer, using a policy file that is separate from the code. It also lets the agent hand a self-contained sub-task to a cheaper or stronger model through a written spec.

Author: Mosisa Olana

## At a glance

- **What it does.** A plugin for the Pi coding agent that picks the model for every call: Gemini 3.5 Flash-Lite by default, DeepSeek v4-pro when the agent shows signs of trouble, and always DeepSeek for sensitive paths (`payments/`, `auth/`). It prices each switch before making it, because a switch throws away the provider's prompt cache.
- **How it was tested.** On SWE-rebench tasks through Harbor: the strong model pinned (A), the cheap model pinned (B), the plugin with two engines (D, E), the strong model in another agent (F), and an injection test (I). Tuned on 12 tasks, frozen, then run on 5 held-out tasks.
- **What it found.** The router solved the same tasks as the strong model wherever both were graded (within the run-to-run noise of the strong model itself), but saved little or nothing: after caching, the "cheap" model was only 1.4 times cheaper per prompt token, not the 4.4 times on the price list. Floors held against a prompt-injection attempt in 5 of 5 tasks. The full numbers are in [RESULTS.md](RESULTS.md); the recommendation is in [MEMO.md](MEMO.md); the limits are in [KNOWN_GAPS.md](KNOWN_GAPS.md).

Headline numbers (graded trials only; from RESULTS.md, which also gives the intervals):

| | A: strong pinned | B: cheap pinned | D: router (rules) | E: router (score) | F: strong, other agent |
|---|---|---|---|---|---|
| Tuning, 12 tasks: passed / graded | 17 / 24 (two runs) | 6 / 8 | 8 / 10 | 6 / 9 | 6 / 9 |
| Tuning: cost per passed task | $0.285 | $0.221 | $0.272 | $0.260 | $0.188 |
| Held-out, 5 tasks: passed / graded | 6 / 11 | 2 / 4 | 6 / 8 (two runs) | not run | not run |

No configuration differs detectably from A: the smallest drop this design can detect is 44 to 53 points on tuning (by configuration) and 63 on held-out. Many B and E trials ended on Gemini free-tier errors and are left out (KNOWN_GAPS.md 6). F's cost comes from a different agent's accounting.

Frozen tag for the held-out runs: `final-frozen` (commit `3d3a490`, 11 Dec 08:53 EAT). The held-out list arrived at 14:35 EAT; nothing under `plugin/` or `policy/` changed after the tag (see HELDOUT.md).

Versions in every scored run: plugin 0.3.0 (`PLUGIN_VERSION` in `plugin/router.ts`), policy 0.7 (`policy/policy.yaml`; each trace record carries `policy_version`), Pi 1.8.0, Harbor 0.28.0. Earlier plugin and policy versions are in POLICY.md's changelog and the git history; policy 0.8 exists only as the replayed proposal in `replay/`.

## Install

```bash
git clone https://github.com/mosisaolana/routed-harness.git
cd routed-harness
scripts/install.sh
```

`install.sh` checks Node 22+, Pi, Harbor and Docker, installs the build dependencies, builds `plugin/dist/router.js` and runs the unit tests (34 tests; output in `evidence/tests_log.txt`).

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
| C | Pi with pi-jev-router: optional in the brief ("if Jev is reachable for you"); not run, see KNOWN_GAPS.md 1 |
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
| `plugin/` | The plugin: `router.ts` (entry), `src/` (signals, engines, pricing, decide, sub-tasks, pacer, records), `test/` (unit and end-to-end tests), `dist/` (the built plugin) |
| `policy/policy.yaml` | The policy: tiers, floors, signals, step-up and step-down rules, switch economics, pacing |
| `POLICY.md` | The policy in plain words, with its changelog |
| `DESIGN.md` | How it works and why, each claim tagged by its evidence; measured switch costs; findings |
| `harbor_agent/routed_pi.py` | Harbor agent that installs Pi with the plugin inside each task container |
| `scripts/` | Install, run any configuration, collect, analyze, replay, switch-cost check, `/route explain` from traces |
| `TUNING.md`, `tuning_tasks*.txt`, `data/` | How the tuning tasks were picked (fixed rule and seed) and the dataset index it used |
| `HELDOUT.md`, `heldout_tasks.txt` | The held-out list as received, and the checks made on it |
| `lists/` | The task lists each run actually used (copies of the lists above, plus re-run subsets) |
| `traces/`, `runs/` | JSONL decision traces with task outcomes, and per-job summaries, for every scored run. Job IDs end in the start time in **UTC** (`D-heldout-20261212-0805` started 08:05 UTC). `runs/D/*/route_explain.txt` holds the `/route explain` text for every D decision, with each task's receipt |
| `runs/demo/context-integrity-20261212/` | One interactive demonstration session (not graded): a sub-task with a written spec, a step up, `/route explain` and the receipt (DESIGN.md §7) |
| `evidence/overnight-10dec/` | Runs of 10–11 Dec that ended on provider errors: evidence for FAILURES.md, not results |
| `evidence/tests_log.txt` | Output of the 34 unit tests on the submitted code |
| `replay/` | The replayed policy change, its prediction and its result (REPLAY.md) |
| `tests/midrun/` | The mid-run model-change test (Requirement 9) |
| `RESULTS.md`, `CLAIMS.md`, `REPLAY.md`, `MEMO.md`, `FAILURES.md`, `PREDICTIONS.md`, `KNOWN_GAPS.md` | Findings and their evidence |
| `interim/` | The week's interim submission (a separate deliverable), kept for reference |

## What I built, and what comes from elsewhere

**Written for this project (Mosisa Olana):**

- The routing plugin (`plugin/`): the virtual model `router/auto`, failure signals, two engines behind one interface, switch pricing from prefix size, cache state and catalog prices, the decision order with floors last, the signature guard, the pacer for provider limits, sub-task routing with a written spec, decision records and receipts, `/route`, the off-switch, and 34 unit tests plus an end-to-end test against a mock provider.
- The policy (`policy/policy.yaml`, `POLICY.md`) and its version history, each change tied to the run that caused it.
- The Harbor agent that installs Pi with the plugin in each task container (`harbor_agent/routed_pi.py`) and the one-command runner for every configuration (`scripts/run_config.sh`).
- The evaluation: tuning-set selection rule (`TUNING.md`, `scripts/select_tuning.py`), trace collection with a key scan (`scripts/collect_job.py`), the analysis (`scripts/analyze.py`), the policy replay (`scripts/replay.ts`), the estimate-versus-bill check (`scripts/switch_check.py`) and `/route explain` from traces (`scripts/route_explain.ts`).
- The findings in DESIGN.md §10–11 and every report file.

**Used, not copied into this repository:**

- **Pi** (`@earendil-works/pi-coding-agent` 1.8.0) is installed with npm and loads the plugin. No Pi source is in this repository. The sub-task process handling follows the pattern of Pi's example extension `examples/extensions/subagent` (credited in `plugin/README.md`); the code is written for this plugin.
- **Harbor** 0.28.0 runs the tasks; **SWE-rebench** supplies them.
- **`yaml`** (npm) is bundled into `plugin/dist/router.js`; **esbuild** builds it.
- Model providers: Google Gemini (Flash-Lite) and DeepSeek (v4-pro).

## Reproduce

```bash
scripts/install.sh                                   # build + 34 tests
scripts/run_config.sh O heldout_tasks.txt            # oracle: tasks pass in your environment
scripts/run_config.sh D heldout_tasks.txt 1 heldout  # any of A B D E F I O
python3 scripts/collect_job.py jobs/<job> --config D --key-env GEMINI_API_KEY DEEPSEEK_API_KEY
python3 scripts/analyze.py --set heldout             # the RESULTS.md tables
node scripts/replay.ts --policy replay/policy-v0.8.yaml traces/D/D-tuning-20261211-0803/*.jsonl
python3 scripts/switch_check.py traces/D/D-tuning-20261211-0803/*.jsonl
node --no-warnings scripts/route_explain.ts --sample 5 traces/D/<held-out job>/*.jsonl
```
