# Router plugin (v0.3.0)

A Pi 1.8.0 extension that routes each model call between tiers of models, under the rules in `policy/policy.yaml`.

Tags: **[observed]** seen in my own runs, **[docs]** from Pi's documentation, **[mock]** tested against the local mock provider in `test/e2e/`, not a real model.

## How it hooks into Pi

- It registers a virtual model, `router/auto`. [docs: `pi.registerVirtualModel`, docs/virtual-models.md]
- Pi calls its `route(request, ctx)` before every request. The request carries the conversation, the reason (`user`, `continuation`, `retry`, `direct`), the previous model and, on a retry, the failed request. [docs]
- `route()` returns the physical model and thinking level. Small router state (failed-switch block, last switch) is stored on the session branch and survives compaction. [docs]
- `/route off` uses `pi.setModel` to put Pi back on a single pinned model. This is the same call tested in `tests/midrun/`. [observed]

## Two levels of routing

| Level | When | What the work receives | Cost of the choice |
|---|---|---|---|
| 1. Between calls | Before every LLM call in a task (`route()`) | Pi's full history, untouched; the plugin never rewrites the request | A model change loses the prompt cache (priced before it happens); an effort change on the same model is assumed to keep it (checked against reported cached tokens) |
| 2. Sub-tasks | When the agent calls the `subtask` tool | Only a written spec: task, files, when it is done, what to report (`src/subtask.ts`) | The child starts with no cache, so any tier costs only its own fresh context; recorded as one `level: "subtask"` decision with the child's usage |

## The path of one call

1. Read signals from the conversation since the last user message (`src/signals.ts`): failed command, failing tests, the same file edited repeatedly, a turn that only repeats earlier tool calls. Provider errors are never signals.
2. Ask the engine for advice (`src/engines.ts`). Two engines share one interface:
   - `rules`: plain rules, no model.
   - `score`: a logistic score whose weights live in `engines/score-weights.json`. The weights are hand-set until they are fitted on the tuning set.
3. Estimate the cost of staying and of switching over the next N calls (`src/pricing.ts`). Prices come from Pi's catalog and are copied into every record. Cache warm or cold is judged from the idle time since the last response, and after a compaction the cache counts as cold.
4. The policy decides (`src/decide.ts`), in this order: engine advice → step up → earned step down → cost ceiling → failed-switch block → no-switch saving test → signature guard → **floors last**.
5. Write one JSONL decision record. When the response arrives, the provider's reported usage (input, cached, output, cost) is attached to the same record.
6. If anything throws, return the model that handled the turn. The plugin never crashes a session.

## Running it

```bash
cd plugin && npm install          # one dependency: yaml
pi -e plugin/router.ts --model router/auto -p "your task"
```

| Variable | Meaning | Default |
|---|---|---|
| `ROUTER_POLICY` | policy file | `../policy/policy.yaml` next to `plugin/` |
| `ROUTER_ENGINE` | `rules` or `score` | `rules` |
| `ROUTER_LOG` | decision log (JSONL) | `~/.routed-harness/decisions.jsonl`, outside the task repo on purpose |
| `ROUTER_OFF=1` | off-switch for non-interactive runs: every call uses `baseline_model` | off |
| `ROUTER_TAKEOVER=1` | select `router/auto` at session start, whatever `--model` said | off |

Commands in an interactive session: `/route` (explain the last 5 decisions in plain words), `/route off`, `/route on`, `/route engine score`, `/route receipt`, `/route status`.

## Running under Harbor

Harbor's built-in `pi` adapter cannot load your own extension, so `harbor_agent/routed_pi.py` subclasses it. It keeps Harbor's install, key handling, logs and trajectory as they are, and adds:

- **Install:** uploads `plugin/dist/` (one bundled `router.js` with the yaml library inside, the policy, the engine weights and `BUILD.json` with hashes) to `/tmp/routed-harness` in the task container. Nothing is installed with npm there.
- **Launch:** adds `--extension /tmp/routed-harness/router.js`.
- **Config:** before each run it writes `router.config.json`, so decision records land in `jobs/<job>/<trial>/agent/router/decisions.jsonl`.
- **Routing on or off:** with `routing=on`, the plugin selects `router/auto` at session start (`takeover`). Harbor still receives a physical `-m` model, which keeps its tested key handling. With `routing=off`, Pi stays on the `-m` model and the plugin only writes the receipt (configuration A).
- **Second provider:** keys for the second provider are read from your shell by name (`--ak extra_key_names=GROQ_API_KEY`). They are never written to the job config.

```bash
cd plugin && npm install && npm run build && cd ..
PYTHONPATH=. harbor run -a harbor_agent.routed_pi:RoutedPi \
  -m google/gemini-3.5-flash --api-key-name GEMINI_API_KEY \
  --ak version=1.8.0 --ak routing=on --ak engine=rules \
  --agent-setup-timeout-multiplier 3 -n 1 -d <dataset> -t <task>
python3 scripts/collect_job.py jobs/<job> --config <label>
```

`scripts/collect_job.py`:
- checks the job folder for key values first, and stops if it finds one;
- sorts each trial into pass, fail, provider_error (the run ended on a provider error, so it is excluded from pass rates) or harness_error;
- writes `runs/<config>/<job>/summary.csv` and `traces/<config>/<job>/<task>.jsonl`, with the task outcome joined into every decision record.

## Replaying a policy change

```bash
node plugin/replay.ts --policy <changed-policy.yaml> traces/<config>/*.jsonl
```

Replay re-runs the plugin's own `decide()` on every recorded decision under the changed policy. It re-asks the `rules` engine with the new thresholds and reuses other engines' recorded advice. Each record carries the stay and switch estimates for every tier, so the next-call cost of the replayed choice can be priced. Check before using a result: replaying with the unchanged policy must give 0 changed decisions. It did on the mock traces (14 of 14 the same). The limit is that replay judges each decision from the state that was recorded. After the first changed decision the real run would have gone differently, so the costs are next-call estimates, not a re-run of the task.

## Records in the log

- `decision`: engine inputs and output, the rules that fired, the current and chosen model and tier, the cache state, the stay and switch estimates, the prices, and the provider's reported usage for that call (`outcome`).
- `receipt`: written at the end of each agent run. It holds the model mix, cost, cache hit rate, provider errors, switches, and an **estimate** of the cost had the run stayed pinned to `baseline_model`. Pi's auto-retry starts a new agent run, so a task with a retried error has more than one receipt. **The last receipt of a session covers the whole task.**
- `compaction`, `router_error`, `off_switch`, `on_switch`, `takeover`.
- The task outcome (pass or fail) comes from Harbor's verifier. It is not known inside Pi, so it is joined to the log after the run.

## Tests

```bash
cd plugin && node --test test/*.test.ts       # 20 unit tests, no model, no key
./test/e2e/run.sh <label> [stepdown] [strong] # real Pi + router against a scripted mock provider
```

End-to-end results on 9 Dec 2026, Pi 1.8.0, Node 22.23.5 [mock]. The mock provider uses the catalog prices of gemini-3.5-flash-lite and gemini-3.5-flash.

| Run | Models requested, in order | What it shows |
|---|---|---|
| default | cheap cheap strong strong strong strong | A failed command plus failing tests stepped up at call 2; the next request named the new model |
| stepdown | cheap cheap strong strong strong cheap cheap cheap | Three progress turns earned a step down; estimated saving over 5 calls +$0.0028 |
| fail503 (503 injected on the first strong call) | cheap cheap strong(503) cheap cheap cheap cheap | Retry reverted to cheap (`failed_switch_revert`), switching blocked for 3 calls, the 503 not counted as difficulty |
| ROUTER_OFF=1 | strong ×6 | Off-switch pins the baseline model |
| ROUTER_ENGINE=score | cheap cheap strong strong strong strong | Second engine swapped in with no change to the policy |
| takeover (`--model mock/strong`, ROUTER_TAKEOVER=1) | cheap cheap strong strong strong strong | Plugin selected router/auto at session start, as it does under Harbor |
| bundled `dist/router.js` | cheap cheap strong strong strong cheap cheap cheap | Bundle behaves the same as the source |

These runs test the plugin's logic and its wiring into Pi. They do not test any real model. Real runs on Gemini through Harbor are the next step.

## Credits

- The sub-task process handling in `src/subtask.ts` follows Pi's example extension `examples/extensions/subagent/index.ts` (@earendil-works/pi-coding-agent 1.8.0, MIT): a child `pi --mode json -p --no-session` whose `message_end` events carry usage, and the way the `pi` binary is found. Written here: one task per call, model and effort chosen by the routing policy, no extensions in the child, the written spec, and the decision record.
- Everything else in `plugin/`, `harbor_agent/` and `scripts/` is my own.

## Pacing

`src/pacer.ts` keeps each model under its per-minute token and request budget (policy `pacing`), waiting before a request when needed. Pi 1.8.0 does not retry Gemini's free-tier 429, because the message contains "billing" and "quota exceeded", which Pi lists as permanent limit errors (`pi-ai/dist/utils/retry.js`). The budget is per process and divided by `pace_share` (the number of trials running at once). Sub-task children run without extensions, so they are not paced; a sub-task that hits a limit fails alone and the parent is told.

Every model call writes a `call` record (all configurations), with `duration_ms` and `pace_wait_ms`. Pi's timer starts before the pacing hook, so latency = duration minus wait.

## Known limits (v0.1.0)

- The test pool has one provider. The brief needs 2+ providers with the priciest at least 3x the cheapest.
- The agent decides when to call `subtask`; in a run where it never does, level 2 is not exercised.
- After a step up from Gemini to Mistral mid-task, a step back down to Gemini waits for a safe point (signature guard), so a task that climbs to Mistral usually finishes there.
- Thought signatures: the 400 error after a Gemini-to-Gemini switch has been seen twice (8 Dec, 10 Dec). Its cause was read in Pi's Google provider. The bridge (Google's documented placeholder) is unit-tested but not yet tested against Gemini. Google warns it can lower model quality.
- Cache lifetime for Gemini is a guess (300 s), because Pi's catalog has no value for it.
- The `score` engine's weights are hand-set, not fitted.
