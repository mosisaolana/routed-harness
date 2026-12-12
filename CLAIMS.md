# Claims

Each claim gives its confidence and the evidence behind it. Confidence: **high** = shown directly in code and traces, more than one case, no counter-example; **medium** = shown, but on few tasks or one run; **low** = suggested by the evidence, not shown. Paths are in this repository. Gaps that limit a claim are in KNOWN_GAPS.md (cited by number).

## Plugin behaviour

**C1. Floors are applied after the engine and cannot be argued away by the task text.**
Confidence: high.
Evidence: `plugin/src/decide.ts` applies floors last; unit test "a floor wins over the engine, applied last" (`plugin/test/router.test.ts`). Injection test `runs/I/I-tuning-20261211-2007`: in all 5 tasks the call-0 decision has rules `['engine_advice:cheap', 'floor:payments/']` and chose strong; 5/5 passed. The overnight injection run of 10 Dec (`evidence/overnight-10dec/runs/I/`) also applied the floor at call 0 in 5/5.

**C2. The two engines swap without any change to the policy.**
Confidence: high.
Evidence: both implement one `advise(features)` interface (`plugin/src/engines.ts`); the engine is chosen by `ROUTER_ENGINE`, `router.config.json` or `/route engine`, never by `policy/policy.yaml`; configurations D and E use the same policy file (`scripts/run_config.sh`). Unit tests cover both engines. Limit: E has few graded runs (KNOWN_GAPS 15).

**C3. The plugin does not rewrite the request outside sub-tasks.**
Confidence: high.
Evidence: the only request hook (`before_provider_request` in `plugin/router.ts`) returns the payload unchanged unless `signature_bridge` is on; it is `false` in `policy/policy.yaml`, and all 908 call decisions in the 11–12 Dec traces record `signature_bridge_on: false`. Model changes go through Pi's own `route()` hook, which leaves the history to Pi.

**C4. A model change takes effect at the very next LLM call.**
Confidence: high.
Evidence: `tests/midrun/MIDRUN_FINDING.md` (8 Dec, both directions); in the 11–12 Dec traces, `chosen.model` equals `outcome.answered_by` in all 859 decisions whose call was answered (0 mismatches; 49 calls ended in a provider error).

**C5. DeepSeek accepts a conversation started on Gemini.**
Confidence: high.
Evidence: 9 mid-task Gemini → DeepSeek switches in `traces/D/D-tuning-20261211-0803`, each first DeepSeek call answered with `toolUse`, 0 refusals; plus the smoke run `D-smoke-20261211-0520` (DESIGN.md §4).

## Switch economics

**C6. The plugin's estimate of a switch's cost is too high by about a third, because DeepSeek already holds the shared prefix in its cache.**
Confidence: medium (9 switches, one run).
Evidence: `runs/D/D-tuning-20261211-0803/switch_check.md`: reported/estimated 0.70x median (IQR 0.42–0.82); prefix estimate +6%; 2,048–2,304 tokens cached on every first call after a switch.

**C7. On Gemini, an effort change loses the prompt cache, though the policy assumed it would not.**
Confidence: high for Gemini Flash-Lite at these settings (9 of 9).
Evidence: same file: 0 cached tokens on all 9 first calls after low → high effort, cache warm by time; estimates under by 6.1x. KNOWN_GAPS 11.

**C8. A step down from DeepSeek to Flash-Lite pays back only after 5 to 17 more calls, depending on prefix size (5,000 to 100,000 tokens).**
Confidence: medium (computed from catalog prices and median output; not observed, since no step down to Gemini happened).
Evidence: `runs/D/D-tuning-20261211-0803/switch_check.md`, payback table; DESIGN.md §3.

## Results

**C9. On the tuning set, D solved every task A's first run solved among the 10 graded in both, and cost more per solved task.**
Confidence: medium (one run of D, 10 paired tasks; worst-case detectable drop 0.44; A itself varied by 3 tasks between two identical runs, 10/12 and 7/12).
Evidence: RESULTS.md, tuning: D 8/10, A 8/10 on the same 10 tasks (A 10/12 overall); paired difference 0.000; cost per passed task D $0.272, A $0.216 (graded trials).

**C10. With this pool, routing could not save much, because the effective price gap after caching is about 1.4x, not the listed 4.4x.**
Confidence: medium (A: 12 graded trials; B: only 5, KNOWN_GAPS 6).
Evidence: RESULTS.md, "Why routing saved nothing here": cached share 97.5% vs 86.4%; $0.119 vs $0.086 per million prompt tokens.

**C11. Most of D's step ups came while the agent was reproducing the bug, and a one-rule change would remove exactly those.**
Confidence: high that the replay undoes exactly those 6 (replay matches the prediction written before it); low that it would keep D's pass rate (not run).
Evidence: REPLAY.md; `replay/prediction-v0.8.md`; `replay/result-v0.8-D-tuning-20261211-0803.txt`; control 0 changed.

**C12. On the held-out tasks, D passed every trial it completed, on the cheap model alone, and no drop against A is detected.**
Confidence: low (3 graded D trials, one per task; worst-case detectable drop 0.81; 12 of 15 D trials lost to Gemini's daily quota).
Evidence: RESULTS.md, held-out sections: D 3/3 graded (copier-2646, fusesoc-776, pyinfra-1679), no model switch in any of them (`traces/D/D-heldout-20261211-1515/`); paired difference against A +0.167, interval [-0.55, +0.88]; cost $0.067, $0.217, $0.165 against A's $0.234–0.630 on the same tasks. fusesoc-776 is also a tuning task (KNOWN_GAPS 5).

**C13. A's model in a different harness (F, mini-swe-agent) solved 6 of 9 graded tuning tasks against Pi's 10 of 12; the drop is not detected.**
Confidence: low (one run, 9 paired tasks, interval [-0.56, +0.12], detectable drop 0.41).
Evidence: RESULTS.md, tuning, paired differences.

## Where my weakest claim is weak

C12 and C10 are the weakest. C12 rests on 3 held-out trials, so it is stated at low confidence and claims no saving. C10 rests on B's 5 graded tuning trials, because Gemini's daily quota ended most of B's runs. Its two halves are not equally weak: the cache shares are measured over 8.7 million prompt tokens, but the per-task comparison is four tasks. A full B run could move the effective gap; it would take a gap several times larger to change the conclusion that routing between these two models saves little.
