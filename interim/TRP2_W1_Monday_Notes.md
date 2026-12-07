# TRP2 Week 1: Monday 7 Dec 2026 working notes

Tags: **[observed]** seen in my own terminal output, **[docs]** read in a documentation page (not yet tested), **[open]** not yet verified.
Nothing in this file contains a key. Log paths are relative to ~/trp2-w1/jobs/.

## 1. Environment and pins

- [observed] Windows with WSL2 Ubuntu, used from VS Code. Docker installed inside Ubuntu (start it with `sudo service docker start` after every WSL restart).
- [observed] WSL memory raised from 3.8 GB to 5.8 GB (`.wslconfig`: memory=6GB, swap=8GB). Disk free: 953 GB.
- [observed] Harbor **0.28.0** (installed with uv 0.13.13).
- [observed] Pi **1.8.0** (`@earendil-works/pi-coding-agent`), installed in container `pi-dev` (image node:22, Node v22.23.5). Never installed on the host.
- [observed] Pi inside Harbor runs is pinned with `--ak version=1.8.0`.

## 2. Datasets

- [observed] `swe-rebench/swe-rebench-leaderboard`: 860 Python tasks, listed twice with two version hashes.
- [observed] `ibragim-badertdinov/swe-rebench-07-2026`: 111 tasks, description says Go, Java, Python, Rust and TypeScript (July 2026 snapshot).
- [open] The brief says the held-out draw comes from the newest window (111 tasks). The July dataset matches the count but not the Python-only description of the leaderboard dataset. Ask the tutors which one the autograder draws from. Do not tune on either until answered.
- [open] How to select tasks by month (`created_at`) for the tuning set is not yet worked out.

## 3. Runs so far

| Job | Agent / model | Result | Notes |
|---|---|---|---|
| 2026-12-07__15-46-31 | oracle | 1 trial, 0 exceptions, reward 1.0, 26m01s | Task `jpadilla__pyjwt-1040`. Setup check passed. Most of the time was probably the first image download (not confirmed). |
| 2026-12-07__19-36-17 | pi, google/gemini-3.5-flash-lite | 0 trials, 1 exception: AgentSetupTimeoutError after 360s | Setup never finished. |
| 2026-12-07__20-11-22 | pi, google/gemini-3.5-flash-lite, setup timeout x3 | 1 trial, 0 exceptions, reward 0.0, 11m36s | **Not a real task failure**: see section 5. |

## 4. Harbor behaviours seen

- [observed] Default concurrency is 4. Use `-n 1` on this machine.
- [observed] Harbor only looks for `OPENAI_API_KEY` by default. For Gemini, pass `--api-key-name GEMINI_API_KEY` (the dry-run table then shows the key as selected, masked).
- [observed] The LiteLLM note "could not resolve model google/gemini-3.5-flash-lite; passing it unchanged" is harmless: Pi accepts that name.
- [observed] Harbor deletes the task image after each trial, so the next run pulls it again.
- [observed] Harbor's Pi setup runs one long command in the task image: install nvm, install Node 22, `npm install -g` Pi at the pinned version, `pi --version`. Run by hand in the task image it took **2m53s real** (the npm step about 2 minutes). The default 360s limit was too tight for this machine; `--agent-setup-timeout-multiplier 3` fixed it.
- [observed] Do not put a key on the command line (`--ae KEY=...`): run settings may be saved under jobs/ and jobs/ will be copied into the graded repository.
- [observed] Key-leak check (`grep -rl "$GEMINI_API_KEY" ~/trp2-w1/jobs`) appeared to print nothing at about 20:35 (screenshot showed the command followed directly by the next prompt). [open] Repeat it for the retry job and before any jobs/ output is copied into runs/.

## 5. Model access findings

- [observed] `pi --list-models` lists 24 Google models with context and output limits but **no prices**.
- [observed] `google/gemini-2.5-flash-lite` fails with 404: "no longer available to new users". A listed model can still be closed to a new account, so test every pool model.
- [observed] `google/gemini-3.5-flash-lite` answered a one-word test prompt.
- [observed] In the Harbor run 20-11-22 the end of `agent/pi.txt` shows Gemini returned **503 "high demand"**, Pi's auto-retry reached attempt 3 and failed, and the last assistant message had zero tokens. Harbor still reported 0 exceptions and reward 0.0.
- Lesson: provider outages look like failed tasks. The evaluation must separate "model answered and failed" from "model never answered" or pass rates will be wrong.
- [observed] Counting each turn once (`turn_end` events in agent/pi.txt) for job 20-11-22: 30 turns = 15 `toolUse` + 15 `error`; sum of per-turn `totalTokens` = 127,552. So the model did answer and Pi acted on 15 turns before and/or between 503 errors; the run ended on errors. Counting raw `stopReason` strings gives larger numbers (58 error, 45 toolUse, 17 pending) because one message appears in several events; do not use those counts.
- [observed] The token total sums each call's full total, and each call resends the conversation, so it measures tokens processed, not new text written.
- [observed] Order of turn outcomes in job 20-11-22 (`uniq -c` over `turn_end` stopReasons): toolUse and error turns alternate through the whole run (runs of 1 to 4 errors between runs of 1 to 3 toolUse turns), ending with 4 errors in a row. So the 503s were intermittent for the full 11 minutes; Pi's auto-retry recovered several times and finally gave up. This run cannot count toward a pass rate. A retry was started at about 20:35 (see open items).
- Lesson: reliability of a free or preview model is part of the experiment. Log provider errors separately from task failures, and decide a rule for re-running tasks that die on provider errors.
- [open] Only one provider so far. The brief needs 2+ providers with the priciest at least 3x the cheapest. A second provider (for example Groq or OpenRouter free models) is still to be set up and checked against current free-tier limits.

## 6. Pi documentation findings (read in the pi-dev container)

- [docs] Virtual models: a plugin registers one with `pi.registerVirtualModel`; its `route(request, ctx)` runs before every request and returns `{ model, thinkingLevel, state }`. A virtual model cannot route to another virtual model.
- [docs] Request reasons: `user`, `continuation`, `retry`, `direct`. Returning `previous` on `continuation` keeps prompt caches valid. Switching models between turns is allowed but loses the prompt cache.
- [docs] Compaction summaries are `direct` requests. State returned by `route()` is stored on the session branch, must be JSON, and survives compaction.
- [docs] If `route()` throws or returns an unusable model, the request ends with an error response. The engine must never crash a session; fall back to `previous`.
- [docs] Pi records the selection (virtual model) and, on each assistant message, the physical model that answered.
- [docs] Extension API also has `pi.setModel`, `pi.setThinkingLevel`, `before_provider_request`, `session_before_compact`, `ctx.getContextUsage()`, `pi.registerCommand`. Not yet compared with the virtual-model route.
- [docs] CLI: `-e <file>` loads an extension, `--model provider/id`, `--thinking <level>`, `-p` non-interactive, `--mode json`.
- [observed] Pi's own example `jev-router.ts` switches once (planning model to a cheaper one after the first successful edit). The brief says pi-jev-router "never switches". The published package v0.5.0 may differ from the example. [open] Read the package before repeating either claim.
- Not covered by Pi's hook (so still my work): switch cost estimates, a readable policy file with floors, step-up and step-down rules, decision records, `/route`, receipts, an off-switch.

## 7. Open items

1. Test and record whether a model change takes effect at the next LLM call (required finding, Requirement 9).
2. Read the pi-jev-router package; check for routers released since 5 Dec.
3. Set up a second provider; choose the model pool; commit a tuning set of about 20 tasks from older windows.
4. Ask tutors: which dataset the held-out draw uses; where Week 1 model credits come from.
5. Sim Hours Monday sitting is not open yet on the platform. Check again tomorrow morning; do it by hand, no agent.
6. Private repo created on GitHub (skeleton and version pins, first commit 2399a9f, 14 files). Commit these notes under interim/ next. Share or submit access for graders later in the week.
6b. [observed] Retry job 2026-12-07__20-34-03 (`jpadilla__pyjwt-1040`, same flags) finished 20:40 after about 6 min: 1 trial, 0 exceptions, reward 0.0. `agent/pi.txt` contains "high demand" 28 times, the last six `stopReason` values are all `error`, and the file ends with a 503 UNAVAILABLE and `auto_retry_end` (attempt 3, success false). Second run in a row ended by a Gemini outage, not a task attempt. Excluded from any pass rate. The run had already finished before the VS Code window restart closed its terminal.
6c. [open] Decide a rule for re-running trials that end on provider errors, and set up a second provider so one outage does not block all work.
7. Delivery: Task 1 text (max 180 words), Task 2.1 initial journey map (from the scenario text only). Calculation sheet for Task 1 is built.
8. Key hygiene: a key was pasted into a chat earlier. Confirm it is deleted in AI Studio and that only the replacement is in use.
