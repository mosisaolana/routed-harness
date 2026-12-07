# The Routed Harness

A plugin for the Pi coding agent that decides, before every model call, which model and reasoning effort to use, prices the cost of switching against the prompt cache, and records every decision so each number in this repository can be traced to a run.

**Status (updated Mon 7 Dec 2026):** setup and tooling done; plugin, policy and evaluation not started. Nothing below claims a result that does not exist yet. See `KNOWN_GAPS.md` for what is open.

## Where to look

| If you want to know... | Read |
|---|---|
| The recommendation and what it costs | `MEMO.md` |
| The numbers, with uncertainty | `RESULTS.md` |
| Every claim and the lines or runs behind it | `CLAIMS.md` |
| What failed, and what was predicted to fail | `FAILURES.md`, `PREDICTIONS.md` |
| The rules the router follows | `POLICY.md` |
| How the engines, switch costs and compaction work | `DESIGN.md` |
| What I tried changing and what happened | `REPLAY.md` |
| What I know is missing | `KNOWN_GAPS.md` |
| Raw evidence | `traces/` (one JSONL record per decision), `runs/` (Harbor output per run) |
| Day-by-day working notes | `interim/` |

## Platform pins

- Pi 1.8.0 (`@earendil-works/pi-coding-agent`)
- Harbor 0.28.0, agent adapter: `pi`
- Node v22.23.5 (inside the task container)
- Models: not chosen yet (the pool is recorded in `POLICY.md` once set)

## Install and run

Not available yet. Both commands below are filled in when the plugin exists, and the frozen tag is named here.

- Install the plugin into pinned Pi: TODO
- Run any configuration (A to F) through Harbor on a task list: TODO
- Frozen tag: TODO

## How evidence is handled

- Every number in `RESULTS.md`, `CLAIMS.md` and `MEMO.md` names the run output and decision records it comes from.
- Provider errors (for example 503 "high demand") are logged separately from task failures and never counted as a model failing a task. See `interim/TRP2_W1_Monday_Notes.md`, section 5, for the first two cases.
- No API key is ever committed. Run settings are checked for keys before anything under `jobs/` is copied into `runs/`.
- Held-out runs are made only after the frozen tag. `HELDOUT.md` is committed as soon as the task list arrives.

## Credits

Pi and its documentation are by their authors (`@earendil-works`). Any code forked from Pi's examples or from a published router package is named here with the files it touches, and my own parts are marked. Nothing is forked yet.
