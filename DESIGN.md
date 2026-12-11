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

The no-switch rule holds a step down that changes the model when the cache is warm and the saving over 5 calls is not positive. An effort-only change keeps the cache **[assumed]**, so the rule does not apply to it.

After the call, the record gets the provider's reported input, cached, cache-write and output tokens and cost, so every estimate can be checked against what happened.

## 4. What each switch loses

| Switch | Loses | Evidence |
|---|---|---|
| Effort only, same model (cheap to mid, mid to cheap) | Nothing expected: same model, same prefix, the thought signatures stay valid | Pi keeps signatures when provider and model match **[read]**: pi-ai `dist/api/google-shared.js`, tool-call branch. Cache kept: **[assumed]**, checked against `cache_read` in the records |
| Gemini to DeepSeek (mid to strong) | The prompt cache (the first DeepSeek call pays full input price). Gemini's thinking is not carried over: Pi sends an empty `reasoning_content` on the earlier messages, which DeepSeek expects | Cache loss **[read]** (virtual-model docs: switching loses the prompt cache). Empty reasoning content **[read]**: pi-ai `dist/api/openai-completions.js`, `requiresReasoningContentOnAssistantMessages`. Accepted by DeepSeek: **[observed]**, smoke run D-smoke-20261211-0520 (sigstore-python-1652): 7 Flash-Lite calls, then 45 v4-pro calls after the step up, 0 provider errors |
| DeepSeek or another model back to Gemini, mid-task | The thought signatures of every tool call written by the other model: Pi drops them, and Gemini 3 rejects the next request (HTTP 400) | **[observed]** twice: `tests/midrun/` (8 Dec) and Harbor run `smoke-routed-pyjwt` call 7 (10 Dec). Cause **[read]** in `google-shared.js`. Policy: the signature guard holds this switch until a safe point |
| Any switch into a sub-task | The child gets no history, only the spec | By construction (section 2) |

## 5. The thought-signature finding and the bridge

Google documents a placeholder value, `skip_thought_signature_validator`, that can stand in for a missing signature, and warns it can lower model quality. The plugin can add it (`signature_bridge` in the policy, `plugin/src/signature.ts`), and in Harbor run `smoke2-bridge-pyjwt` a mid-task Gemini-to-Gemini step up then went through (call 20, 20 placeholders, answered normally) **[observed]**. The bridge rewrites the outgoing request outside a sub-task, so it is **off** in the graded policy; the guard is used instead.

## 6. Pacing (provider limits)

Gemini's free tier answers a request over its per-minute input-token limit with a 429. The error text contains "billing" and "quota exceeded", which Pi 1.8.0 lists as permanent limit errors, so it does not retry, and the run ends **[observed]** (overnight jobs of 10 to 11 Dec; **[read]** pi-ai `dist/utils/retry.js`). The plugin's pacer (`plugin/src/pacer.ts`) keeps each model under 80% of its per-minute token and request limits, waiting before a request when needed. It divides the budget by the number of trials running at once, because the limit is shared by the whole project. Every call writes a `call` record with its duration and its pacing wait, because Pi's call timer starts before the plugin's request hook **[read]** (`google-generative-ai.js`): latency is reported without the wait.

## 7. Compaction

A compaction summary is a `direct` request: the router returns the previous model and makes no decision. After a `session_compact` event, the next call is treated as a cold cache (a cheap moment for a switch). Router state (failed-switch block, last switch) is returned from `route()` and stored on the session branch, so it survives compaction **[read]**: Pi docs, virtual models.

## 8. The mid-run model-change finding (Requirement 9)

**Question:** does a model change during a run take effect at the next LLM call?
**Answer:** yes. On 8 Dec, a test extension (`tests/midrun/midrun_test.ts`) called `pi.setModel` at the end of turn 1. In both directions the very next request payload named the new model, and `model_select` fired before turn 2 **[observed]** (`tests/midrun/MIDRUN_FINDING.md`, logs in the same folder). The router uses `route()`, which chooses the model per request by design. Its effect at the next call is shown in every decision record by `chosen.model` against `outcome.answered_by`, and in Harbor by the takeover record in `smoke-routed-pyjwt`.

## 9. Off-switch

`/route off` puts Pi on the baseline model with `pi.setModel`, and `ROUTER_OFF=1` does the same for non-interactive runs. Configuration A runs with routing off: the plugin loads only to write the receipt.
