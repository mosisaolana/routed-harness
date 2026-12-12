# Design

Plugin v0.3.0, policy v0.7. Pool: gemini-3.5-flash-lite at low effort (cheap) and at high effort (mid); deepseek-v4-pro at high effort (strong, configuration A). Pi 1.8.0, Harbor 0.28.0. Author: Mosisa Olana.
Tags: **[observed]** seen in my own runs or logs, **[read]** read in Pi's source or documentation, **[assumed]** a working assumption that the decision records will check, **[mock]** tested only against the local mock provider.

## 1. Engines and the one interface they share

Every engine implements `advise(input) -> { tier, confidence, reason }` (`plugin/src/engines.ts`). The input is a set of features computed from the conversation since the last user message: counts of failed commands, failing tests, files edited repeatedly, and turns that only repeat earlier tool calls (all over the last 3 turns), plus the run of progress turns, the number of turns, and the task text's length and named paths.

- **Engine 1, `rules`:** no model. Step up a tier when at least 2 failure signals fall in the window; step down after 3 progress turns.
- **Engine 2, `score`:** a logistic score over the same features, with weights in `plugin/engines/score-weights.json` (hand-set starting values; refitted only on tuning traces).

An engine only advises. `decide()` (`plugin/src/decide.ts`) applies the policy in a fixed order: engine advice, step up, earned step down, cost ceiling, failed-switch block, no-switch test, signature guard, latency target, then **floors last**, so no engine and no task text can end below a floor. An engine that throws keeps the current tier. Engines are swapped with `ROUTER_ENGINE` or `/route engine`, without touching the policy file.

## 2. Two levels of routing and what each receives

| Level | When | Context the work receives | Cost of the choice |
|---|---|---|---|
| 1. Between calls | Before every LLM call: Pi's virtual model `router/auto` calls `route()` **[read]** | Pi's full history, untouched. The plugin never rewrites the request (the signature bridge that would is off, section 5) | A model change loses the prompt cache. A change of effort on the same model is priced as keeping it **[assumed]** |
| 2. Sub-tasks | When the agent calls the `subtask` tool | Only a written spec: task, files, when it is done, what to report (`plugin/src/subtask.ts`). No parent history | The child starts with an empty context, so there is no cache to lose: the cheapest moment to use another model |

The sub-task child is a separate `pi --mode json -p --no-session --no-extensions` process (adapted from Pi's own sub-agent example; credit in `plugin/README.md`). Its provider-reported usage is summed into one decision record with `level: "subtask"`, and into the receipt.

## 3. Switch-cost model

Before each call (`plugin/src/pricing.ts`), with prices per million tokens from Pi's model catalog, copied into every record:

- **Prefix** = the previous request's input, cached and new tokens, plus its output, plus about one token per 4 characters added since.
- **Cache warm or cold** = time since the end of the last response compared with the cache lifetime (Pi's catalog value, or 300 s from the policy **[assumed]**). After a compaction the cache counts as cold.
- **Stay, next call** = prefix x cache-read price (cold: input price) + output x output price.
- **Switch, next call** = prefix x (new input price + new cache-write price) + output x new output price. This is where the cache-write premium enters.
- **Over N calls** (N = 5): stay and switch totals, where later calls on either model read their own cache. Saving = stay - switch.

The no-switch rule holds a step down that changes the model when the cache is warm and the saving over 5 calls is not positive. An effort-only change keeps the cache **[assumed]**, so the rule does not apply to it. The measurement below shows this is false for Gemini (KNOWN_GAPS.md 11).

After the call, the record gets the provider's reported input, cached, cache-write and output tokens and cost, so every estimate can be checked against what happened.

### Checked against what the providers reported

`scripts/switch_check.py` compares, for every call decision, the estimate logged before the call with the cost of the provider-reported usage after it. On D's tuning run (`runs/D/D-tuning-20261211-0803/switch_check.md`, 600 decisions) **[observed]**:

| Decision | n | Reported / estimated cost (median) | Why they differ |
|---|---|---|---|
| Model switch, Gemini to DeepSeek | 9 | 0.70x (IQR 0.42-0.82) | The prefix estimate is close (+6% median), but DeepSeek served 2,048 to 2,304 tokens from cache on the very first call after the switch: the system prompt and tool definitions, cached from earlier sessions of the same account. The model assumes a fully cold cache, so it over-estimates a switch's cost |
| Effort change, Flash-Lite low to high | 9 | 6.1x | Gemini reported **0 cached tokens on all 9** first calls at the new effort, with the cache warm by time. The model assumes an effort change keeps the cache. That assumption is false for Gemini |
| Stay on the same model and effort | 582 | 1.48x (DeepSeek 1.25x, Flash-Lite 2.26x) | Each call adds an uncached suffix (the new tool result) and its output size varies (reasoning); the estimate uses recent medians. Gemini's implicit cache covered a median 83% of the prompt, DeepSeek's 99% |

Worked example (tox-3683, call 5): the agent had 2 failure signals in its last 3 turns; the rules engine advised strong; the step-up rule moved mid (Flash-Lite, high) to strong (DeepSeek). Estimated next call: stay $0.00020, switch $0.00485 (3,563-token prefix, all at full input price). Reported: $0.00309, with 2,176 of 4,190 prompt tokens cached.

**When a switch pays.** A step up is never a saving; it is made for the task. A step down from DeepSeek to Flash-Lite pays only if the task continues long enough for the cheaper warm calls to repay the cold first call (catalog prices, 124 output tokens per call, the median reported):

| Prefix (tokens) | Saving per warm call | One-off cost of the cold first call | Calls to pay back |
|---|---|---|---|
| 5,000 | $0.00025 | $0.00135 | 5.4 |
| 20,000 | $0.00046 | $0.00540 | 11.7 |
| 50,000 | $0.00088 | $0.01350 | 15.3 |
| 100,000 | $0.00158 | $0.02700 | 17.1 |

With a 5-call horizon, the no-switch rule holds a step down once the prefix passes about 5,000 tokens, which in these tasks happens within the first ten calls; after that a step down is only made at a cheap moment (cold cache).

## 4. What each switch loses

| Switch | Loses | Evidence |
|---|---|---|
| Effort only, same model (cheap to mid, mid to cheap) | Nothing expected: same model, same prefix, the thought signatures stay valid | Pi keeps signatures when provider and model match **[read]**: pi-ai `dist/api/google-shared.js`, tool-call branch. Cache kept: **[assumed]**, and **false for Gemini [observed]**: on all 9 first calls after a low-to-high effort change, Gemini reported 0 cached tokens (`runs/D/D-tuning-20261211-0803/switch_check.md`). So an effort change on Gemini also costs a cold prompt |
| Gemini to DeepSeek (mid to strong) | The prompt cache (the first DeepSeek call pays full input price). Gemini's thinking is not carried over: Pi sends an empty `reasoning_content` on the earlier messages, which DeepSeek expects | Cache loss **[read]** (virtual-model docs: switching loses the prompt cache), but **partial [observed]**: DeepSeek served about 2,200 tokens (system prompt and tools) from cache on the first call after each of 9 switches. Empty reasoning content **[read]**: pi-ai `dist/api/openai-completions.js`, `requiresReasoningContentOnAssistantMessages`. Accepted by DeepSeek: **[observed]**, smoke run D-smoke-20261211-0520 (sigstore-python-1652): 7 Flash-Lite calls, then 45 v4-pro calls after the step up, 0 provider errors |
| DeepSeek or another model back to Gemini, mid-task | The thought signatures of every tool call written by the other model: Pi drops them, and Gemini 3 rejects the next request (HTTP 400) | **[observed]** twice: `tests/midrun/` (8 Dec) and Harbor run `smoke-routed-pyjwt` call 7 (10 Dec). Cause **[read]** in `google-shared.js`. Policy: the signature guard holds this switch until a safe point |
| Any switch into a sub-task | The child gets no history, only the spec | By construction (section 2) |

## 5. The thought-signature finding and the bridge

Google documents a placeholder value, `skip_thought_signature_validator`, that can stand in for a missing signature, and warns it can lower model quality. The plugin can add it (`signature_bridge` in the policy, `plugin/src/signature.ts`), and in Harbor run `smoke2-bridge-pyjwt` a mid-task Gemini-to-Gemini step up then went through (call 20, 20 placeholders, answered normally) **[observed]**. The bridge rewrites the outgoing request outside a sub-task, so it is **off** in the graded policy; the guard is used instead.

## 6. Pacing (provider limits)

Gemini's free tier answers a request over its per-minute input-token limit with a 429. The error text contains "billing" and "quota exceeded", which Pi 1.8.0 lists as permanent limit errors, so it does not retry, and the run ends **[observed]** (overnight jobs of 10 to 11 Dec; **[read]** pi-ai `dist/utils/retry.js`). The plugin's pacer (`plugin/src/pacer.ts`) keeps each model under 80% of its per-minute token and request limits, waiting before a request when needed. It divides the budget by the number of trials running at once, because the limit is shared by the whole project. Every call writes a `call` record with its duration and its pacing wait, because Pi's call timer starts before the plugin's request hook **[read]** (`google-generative-ai.js`): latency is reported without the wait.

## 7. Compaction

A compaction summary is a `direct` request: the router returns the previous model and makes no decision. After a `session_compact` event, the next call is treated as a cold cache (a cheap moment for a switch). Router state (failed-switch block, last switch) is returned from `route()` and stored on the session branch, so it survives compaction **[read]**: Pi docs, virtual models. In the graded runs no compaction happened: of the 1,704 call decisions in the router's traces (D, E, I), none has cache reason `after_compaction` **[observed]**. In the demonstration session below, `/compact` was refused by Pi twice ("Nothing to compact (session too small)"), the second time after 23 calls and about 33,000 prompt tokens. Pi decides when a session is worth compacting; the plugin cannot cause one. The path is covered by a unit test only.

### Demonstration session, 12 Dec (not a graded run)

To show both routing levels with real providers, one interactive session was run in the `pi-dev` container with the frozen build (`router.js` hash 85c3bbd45ed6, the same as the tag), the rules engine and policy 0.7, on a two-function file with a planted bug (`runs/demo/context-integrity-20261212/`: `decisions.jsonl`, the final `calc.py` and `test_calc.py`). Three prompts: fix `add()` using the sub-task tool marked hard; add `sub()`; add docstrings and pytest tests and run them. What the log shows **[observed]**:

- **Level 2.** The sub-task decision (`level: "subtask"`) chose strong (DeepSeek, high) because the caller marked it hard, with `context.receives: "written spec only (no parent history)"` and the 596-character spec recorded in full. The child process's cost ($0.0063) is reported separately in the receipt. The parent stayed on Flash-Lite.
- **Level 1.** Calls 0–10 stayed on cheap. The tests the agent wrote failed; with 2 failure signals in 3 turns the step-up rule moved cheap → mid at call 11 (an effort change, estimated free because the cache was assumed kept; §4 shows that assumption is false on Gemini), and with a third signal mid → strong at call 12. The plugin priced that switch before making it ($0.0040 one-off; −$0.0044 over 5 calls) and made it anyway, because a step up is for the task's sake, not a saving (§3). Calls 13–22 stayed on DeepSeek; it served 4,480 of 4,602 prompt tokens from cache by call 18.
- `/route explain 5` printed the plain-language lines for calls 18–22 from the same records.

The final receipt reported 16 calls where the trace holds 23 answered calls; KNOWN_GAPS 27.

## 8. The mid-run model-change finding (Requirement 9)

**Question:** does a model change during a run take effect at the next LLM call?
**Answer:** yes. On 8 Dec, a test extension (`tests/midrun/midrun_test.ts`) called `pi.setModel` at the end of turn 1. In both directions the very next request payload named the new model, and `model_select` fired before turn 2 **[observed]** (`tests/midrun/MIDRUN_FINDING.md`, logs in the same folder). The router uses `route()`, which chooses the model per request by design. Its effect at the next call is shown in every decision record by `chosen.model` against `outcome.answered_by`, and in Harbor by the takeover record in `smoke-routed-pyjwt`.

## 9. Off-switch

`/route off` puts Pi on the baseline model with `pi.setModel`, and `ROUTER_OFF=1` does the same for non-interactive runs. Configuration A runs with routing off: the plugin loads only to write the receipt.

## 10. Why routing saved nothing with this pool

The pool meets the brief's price rule on the list: DeepSeek v4-pro costs 4.4x Flash-Lite per input token. What an agent pays is mostly cached input, and the two providers cache very differently **[observed]**, on every graded tuning trial of the two pinned configurations (A: both runs, 24 trials; B: all runs, 8 trials):

| | A (DeepSeek, pinned) | B (Flash-Lite, pinned) |
|---|---|---|
| Prompt tokens served from cache | 97.9% | 84.7% |
| Prompt tokens per graded trial (mean) | 1.81 M | 2.14 M |
| Effective cost per million prompt tokens (all costs / all prompt tokens) | $0.111 | $0.077 |

The effective gap is 1.4x, not 4.4x, and Flash-Lite used more tokens per task. On the 7 tasks both graded, B averaged $0.17 per graded trial and A $0.18. Routing can only save the difference between tiers, so with this pool there was little to save, and D, which also paid for cold caches at each switch, cost about what A did. Source: `runs/A/`, `runs/B/` summaries; computed in RESULTS.md.

## 11. Findings outside the brief (Ownership)

Each was found while building or running the plugin and is backed by a file or a trace:

1. **Pi drops Gemini thought signatures written by another model**, so a mid-task switch onto Gemini fails with HTTP 400 (`pi-ai/dist/api/google-shared.js`, tool-call branch; smoke run `smoke-routed-pyjwt` call 7). Section 4.
2. **Pi treats Gemini's free-tier 429 as permanent** because its text contains "quota exceeded" (`pi-ai/dist/utils/retry.js`), so a rate limit ends the run instead of waiting (overnight runs, 10 Dec). Section 6.
3. **Pi's call timer starts before the request hook** (`google-generative-ai.js`), so pacing waits inflate `durationMs`. Section 6.
4. **Pi turns its default "medium" effort into "high" on deepseek-v4-pro** (`models.js`, `clampThinkingLevel`), so "default effort" for configuration A is high.
5. **Pi sends an empty `reasoning_content` for other models' messages to DeepSeek** (`openai-completions.js`), and DeepSeek accepts it (9 switches, 0 refusals).
6. **Gemini does not keep the prompt cache across an effort change** on the same model: 0 cached tokens on 9 of 9 first calls (section 3). The policy assumed it would.
7. **DeepSeek caches the shared prefix across sessions**: about 2,200 tokens cached on the first call after a switch (section 3), and 99.7% of a 20,407-token prompt cached after an idle gap the plugin judged cold.
8. **Mistral's free plan returned HTTP 402 `billing_no_api_budget_configured` on every request** (10 Dec), so the pool moved to DeepSeek (POLICY.md v0.7).
9. **Gemini Flash-Lite's free tier is 500 requests per day per project**, and Pi's retries of 503 answers count against it (quota id in the 429 responses, 11 Dec).
