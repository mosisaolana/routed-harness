# Known gaps

What this submission does not do, or does only in part, and what that means for the results. Each item names its evidence. Items are grouped by the rubric row they affect most.

## Evaluation design

1. **Configuration C (an existing router) was not run.** pi-jev-router needs Jev, which needed paid credits I did not have. A, B, D, E, F and I were run.
2. **Tuning repeats are short of the brief.** The brief asks for A and the best configuration three times on the tuning set. A was run twice on the tuning set (`A-tuning-20261211-0543` and the Saturday repeat) and D once. Gemini's free daily quota (gap 6) and the spend cap (gap 7) did not allow more. Run-to-run variation is therefore measured for A only.
3. **The held-out set is 5 tasks, not 20.** The tutor released one list of five for everyone (`HELDOUT.md`). The smallest pass-rate drop such a set can detect is large; RESULTS.md states it for each view and makes no "no loss" claim below it.
4. **One held-out task cannot pass here.** `sigma67__ytmusicapi-909_interface` needs YouTube Music credentials and the live service; Harbor's oracle (the reference fix) fails it in this environment (`runs/O/O-heldout-20261211-1150/`). RESULTS.md reports the held-out set three ways: all 5 tasks, the 4 the oracle passes, and the 3 that also are not in the tuning set.
5. **One held-out task is also a tuning task.** `olofk__fusesoc-776_interface` is tuning task 7 (`tuning_tasks.txt`, committed before tuning). The 3-task view leaves it out.
6. **Many trials were lost to Gemini's free daily quota.** Flash-Lite's free tier allows 500 requests per day per Google project (quota id `GenerateRequestsPerDayPerProjectPerModel-FreeTier`, value 500, read in the 429 responses in `traces/B/` and `traces/D/`). Pi also retries Gemini's frequent 503 "high demand" answers, and every retry counts against the quota. Lost: most of B's two tuning runs, 12 of 15 trials in each of B's and D's held-out ×3 runs, and E's first tuning run. These trials are classified `provider_error` and left out of every pass rate; they are not counted as failures. Lost held-out and tuning trials are being re-run after the quota reset (12 Dec 11:00 EAT); this version of the repository was committed before those runs finished, so D has 3 graded held-out trials and B 2. Two Google projects were used, one key each: tuning runs on the first, held-out and later runs on the second (`KEYS_FILE=~/.trp2_keys2`). The model and settings are the same; only the quota differs.
7. **Spend cap.** DeepSeek ran on a prepaid balance (about $15 in total). Repeats beyond those listed were not affordable.
8. **Harness errors.** Some trials ended before the agent ran: Pi's install in the task container timed out (`AgentSetupTimeoutError` after 1,080 s) when two jobs installed at once over a slow connection, a Docker compose failure, and one network loss during a router change on 11 Dec 22:59 that stopped Harbor from reaching its task registry (F was restarted at 00:02). These trials are classified `harness_error` and excluded. The injection test was re-run alone and completed (`I-tuning-20261211-2007`, 5/5 graded).
9. **Runs on 10 Dec are not results.** They ended in provider errors (Mistral's free plan has no API access; Gemini per-minute limits with no pacing yet). They are kept in `evidence/overnight-10dec/` as evidence for FAILURES.md only.
10. **One machine, at most three trials at once.** 7.9 GB RAM. Latency per task includes waiting on this machine; RESULTS.md reports per-call latency from the providers' timings, with the plugin's pacing waits subtracted.

## Switch economics

11. **The mid tier's premise is false for Gemini.** The policy assumes an effort change on the same model keeps the prompt cache. Gemini reported **0 cached tokens on all 9** first calls after a low → high effort change (`runs/D/D-tuning-20261211-0803/switch_check.md`). The plugin therefore under-estimates those calls about 6×. The frozen policy keeps the assumption; DESIGN.md §3 records the measurement.
12. **The pool's price gap is much smaller than its price list.** DeepSeek v4-pro lists 4.4× Flash-Lite per input token and 1.6× per output token, which meets the brief's 3× rule on input only. After caching, the effective price per million prompt tokens on the tuning runs was $0.119 (A, DeepSeek, 97.5% cached) against $0.086 (B, Flash-Lite, 86% cached): 1.4× (RESULTS.md, "Why routing saved nothing here"). A pool with a larger effective gap is where routing can pay.
13. **Cache lifetime is a guess.** 300 s for both providers (`policy/policy.yaml`); Pi's catalog has no value. DeepSeek served 99.7% of a prompt from cache after an idle gap the plugin judged "cold", so the guess is conservative for DeepSeek.
14. **Cost is computed, not billed line by line.** Per-call cost is the provider's reported usage (input, cached, cache-write, output) times Pi's catalog prices, copied into each record. F has no router, so its cost is Harbor's agent-reported cost from the same usage. Neither was reconciled line by line against invoices; the DeepSeek balance moved by amounts consistent with them.

## Policy and engines

15. **E (engine 2, score) has little graded tuning data.** Its first tuning run was lost to the quota and to setup timeouts (`runs/E/E-tuning-20261211-1720/`: 0 graded of 12). It is being re-run after the quota reset on 12 Dec; this version of the repository was committed before that run finished. The engine swaps without a policy change and is unit-tested (`plugin/test/router.test.ts`); its weights are hand-set (`engines/score-weights.json`, v0.1-handset), not fitted.
16. **D was named best before E had tuning results.** The held-out list arrived (11 Dec 14:35 EAT) before E had run. D was the only routed configuration with tuning data, so it was named best (`HELDOUT.md`).
17. **The step-up rule fires during bug reproduction.** In D's tuning traces, 6 of 8 signal-driven step ups came at calls 3 to 10, before the agent's first edit. Policy v0.8 (count signals only after the first edit) was tested by replay only and is not in the frozen plugin (REPLAY.md).
18. **The policy check does not reject a floor that points at an empty tier.** The strong tier was filled in every policy used in a scored run, but the check would not stop a careless edit.
19. **Floors match a path prefix as a substring.** `auth/` also matches inside a longer word; line-bot-sdk's task text triggered `floor:auth/` at call 0. The records keep the floor that matched, not the text, and I have not checked whether the match was a real `auth/` path. Fixed in the unadopted v0.8.

## Context integrity

20. **The signature bridge is off.** Gemini rejects history containing another provider's tool calls without a thought signature. Google's documented fallback value fixes this, and the plugin can add it (`signature_bridge: true`, tested on real Gemini on 10 Dec), but that rewrites the request outside a sub-task, which the brief forbids. With it off, the signature guard blocks switches onto Gemini after another model's tool call in the same turn, so a task that steps up to DeepSeek cannot come back down.
21. **Sub-tasks did not occur in the graded runs.** Level-2 routing runs only when the agent calls the `subtask` tool; no agent did in the tuning or held-out runs (0 records with `level: "subtask"` in `traces/`; sub-task column in RESULTS.md). Level 2 is exercised by unit tests and the mock provider (`plugin/test/e2e/`).
22. **No compaction happened in the graded runs.** Of 942 call decisions in the tuning and held-out traces, none has cache reason `after_compaction` (911 `within_lifetime`, 28 `no_previous_call`, 3 `cache_cold_after_idle`; counted on 12 Dec morning). The plugin treats compaction as a cache reset (`session_compact` marks the cache cold before the next call; unit-tested), but no run reached Pi's compaction threshold, so this path is shown only by the test.

## Pi and providers (behaviour outside the plugin that affects results)

23. Pi fills an empty `reasoning_content` on other models' assistant messages when calling DeepSeek (`openai-completions.js`); DeepSeek accepted it in every switch.
24. Pi clamps its default "medium" effort to "high" on deepseek-v4-pro (`models.js`, `clampThinkingLevel`), so configuration A's "default effort" runs at high.
25. Pi treats Gemini's free-tier 429 as permanent (the text contains "quota exceeded"; `pi-ai/dist/utils/retry.js`), so a quota error ends the run instead of waiting.
26. Pi's `durationMs` starts before the plugin's request hook; the plugin records its own pacing wait and the analysis subtracts it.
