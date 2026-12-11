# Known gaps

What this submission does not do, or does only partly, and what that means for the results. Items marked *(to confirm)* are checked against the tuning and held-out data before submission.

## Evaluation

1. **Configuration C (Jev) was not run.** pi-jev-router needs Jev, which was not reachable without paid credits. The comparison with an existing router is therefore missing; A, B, D, E and F are reported.
2. **Small samples.** Tuning is 12 tasks (A and the best configuration ×3, the rest ×1); held-out is 20 tasks ×1 for A, B and the best configuration. RESULTS.md reports the smallest pass-rate drop each comparison could detect. Differences smaller than that are reported as "not detected", not as "no difference".
3. **The pool meets the 3× price rule on input only.** DeepSeek v4-pro costs 4.4× Gemini 3.5 Flash-Lite per input token ($1.32 vs $0.30 per 1M) but 1.6× per output token ($3.96 vs $2.50). Coding-agent calls are dominated by input (the whole history is resent each call), so input price drives cost, but the gap between tiers is narrower than in a pool with a larger output-price spread. POLICY.md states this reading of the rule.
4. **The cheap and mid tiers are the same model.** Mid is Flash-Lite at high effort. This keeps the prompt cache and thought signatures across the cheap↔mid step, but mid is not a different model's capability.
5. **One machine, two parallel trials.** 7.9 GB RAM limited runs to two at a time. Wall-clock latency includes queueing on this machine; RESULTS.md reports model latency from the providers' timings minus pacing waits.
6. **Free-tier rate limits.** Gemini calls ran on the AI Studio free tier (15 requests and 250K input tokens per minute for Flash-Lite). The plugin's pacer waits before a call would exceed the limit, and every wait is recorded. Pacing waits are excluded from latency figures but do lengthen runs.
7. **Spend cap.** DeepSeek runs were paid from a small prepaid balance. *(to confirm: whether every planned repeat ran; any repeat dropped for budget is listed here.)*
8. **Runs on 10 Dec are excluded from the results.** They ended in provider errors (Mistral's free plan has no API access; Gemini's per-minute limit with no pacing). They are kept in `runs/` as evidence for FAILURES.md and the design changes they caused (pacer, provider change), not as results.

## Plugin

9. **The signature bridge is off in graded runs.** Gemini 3 rejects history containing another provider's tool calls without a thought signature (HTTP 400). Google's documented fallback value fixes this, and the plugin can add it (`signature_bridge: true`, tested on real Gemini), but that rewrites the request outside a sub-task, which the context-integrity rule forbids. With it off, the signature guard blocks any switch to Gemini once a DeepSeek tool call is in the current turn. In practice: once a task steps up to strong, it cannot step back down to Flash-Lite for the rest of that turn. *(to confirm against D/E traces: how often step-down was blocked by the guard.)*
10. **Score-engine weights are hand-set.** `engines/score-weights.json` (v0.1-handset) was not fitted; 12 tuning tasks are too few to fit a logistic model honestly.
11. **Sub-tasks happen only when the agent asks.** Level-2 routing runs when the model calls the `subtask` tool. If it rarely does, level 2 is exercised mainly by the tests and the mock. *(to confirm: count of sub-task calls in tuning and held-out.)*
12. **Cost is computed, not billed.** Per-call cost is the provider's reported token usage (input, cached, cache-write, output) times Pi's catalog prices, copied into each record. It was not reconciled against the providers' invoices line by line.
13. **Pi changes some requests itself.** These are Pi's behaviours, not the plugin's, but they affect what the models see: Pi fills an empty `reasoning_content` on other models' assistant messages when calling DeepSeek (accepted by DeepSeek in the smoke run), and clamps Pi's default "medium" effort to "high" on v4-pro, so configuration A's "default effort" runs at high.
14. **Provider-side timing is inflated by pacing in Pi's own `durationMs`.** Pi starts the clock before the plugin's pacing wait. The plugin records the wait separately and the analysis subtracts it.
