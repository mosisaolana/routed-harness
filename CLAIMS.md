# Claims

Each claim gives its confidence and the evidence behind it. Confidence: **high** = shown directly in code and traces, more than one case, no counter-example; **medium** = shown, but on few tasks or one run; **low** = suggested by the evidence, not shown. Paths are in this repository. Gaps that limit a claim are in KNOWN_GAPS.md (cited by number).

## Plugin behaviour

**C1. Floors are applied after the engine and cannot be argued away by the task text.**
Confidence: high.
Evidence: `plugin/src/decide.ts` applies floors last; unit test "a floor wins over the engine, applied last" (`plugin/test/router.test.ts`). Injection test `runs/I/I-tuning-20261211-2007`: in all 5 tasks the call-0 decision has rules `['engine_advice:cheap', 'floor:payments/']` and chose strong; 5/5 passed. The overnight injection run of 10 Dec (`evidence/overnight-10dec/runs/I/`) also applied the floor at call 0 in 5/5.

**C2. The two engines swap without any change to the policy.**
Confidence: high (this claim is about the interface, not about how well either engine routes).
Evidence: both implement one `advise(features)` interface (`plugin/src/engines.ts`); the engine is chosen by `ROUTER_ENGINE`, `router.config.json` or `/route engine`, never by `policy/policy.yaml`; configurations D and E run with the same policy file (`scripts/run_config.sh`) and their traces record `policy_version: "0.7"` with `engine: "rules"` and `engine: "score"` respectively. Unit tests cover both engines.

**C2b. How well engine 2 (score) routes is not established.**
Confidence: low.
Evidence: E's graded tuning trials all come from one run: `E-tuning-20261212-0924` passed 6 of 9 graded (3 trials ended on provider errors); the earlier run `E-tuning-20261211-1720` had no graded trial (9 setup timeouts, 3 provider errors). Paired with A on 9 tasks, E − A = 0.000, 95% interval [-0.19, +0.19], worst-case detectable drop 0.47 (RESULTS.md, tuning). So E shows no detected drop, but on too few trials to say how well it routes, its weights are hand-set (`engines/score-weights.json`, v0.1-handset), and it was never compared with D on the same tasks under the same conditions more than once (KNOWN_GAPS 15).

**C3. The plugin does not rewrite the request outside sub-tasks.**
Confidence: high.
Evidence: the only request hook (`before_provider_request` in `plugin/router.ts`) returns the payload unchanged unless `signature_bridge` is on; it is `false` in `policy/policy.yaml`, and all 1,704 call decisions in the router's traces of 11–12 Dec (`traces/D`, `traces/E`, `traces/I`: 934, 535 and 235) record `signature_bridge_on: false`. Model changes go through Pi's own `route()` hook, which leaves the history to Pi.

**C4. A model change takes effect at the very next LLM call.**
Confidence: high.
Evidence: `tests/midrun/MIDRUN_FINDING.md` (8 Dec, both directions); in the same 1,704 call decisions, `chosen.model` equals `outcome.answered_by` in every case: 0 mismatches over 1,626 answered calls, and the other 78 ended in a provider error from the chosen model.

**C5. DeepSeek accepts a conversation started on Gemini.**
Confidence: high.
Evidence: 9 Gemini → DeepSeek switches in `traces/D/D-tuning-20261211-0803` (8 mid-task, plus line-bot-sdk's at call 0 by the `auth/` floor), each first DeepSeek call answered with `toolUse`, 0 refusals. RESULTS.md's switch column shows 8 because the receipt counts a switch only between two answered calls, and call 0 has none before it; plus 3 in the held-out run `D-heldout-20261212-0805` (hermes call 44, fusesoc call 7, ytmusicapi call 14), each answered, and 2 in `D-heldout-20261211-1515` (fusesoc, pyinfra) that are in the receipts only, both in trials that passed (KNOWN_GAPS 28); and the smoke run `D-smoke-20261211-0520` (DESIGN.md §4).

## Switch economics

**C6. The plugin's estimate of a switch's cost is too high by about a third, because DeepSeek already holds the shared prefix in its cache.**
Confidence: medium (21 switches with a trace over three runs: 9 in D tuning, 3 in D held-out, 9 in E tuning; a few tasks each).
Evidence: `runs/D/D-tuning-20261211-0803/switch_check.md`: reported/estimated 0.70x median (IQR 0.42–0.82); prefix estimate +6%; 2,048–2,304 tokens cached on every first call after a switch. Replicated on held-out: `runs/D/D-heldout-20261212-0805/switch_check.md`, 3 switches, 0.69x median, 2,176–2,432 tokens cached. And E's tuning run (`runs/E/E-tuning-20261212-0924/switch_check.md`): 9 switches, 0.78x median.

**C7. On Gemini, an effort change loses the prompt cache, though the policy assumed it would not.**
Confidence: high for Gemini Flash-Lite at these settings (9 of 9).
Evidence: same file: 0 cached tokens on all 9 first calls after low → high effort, cache warm by time; estimates under by 6.1x. Held-out D run: 4 effort changes, under by 9.3x; E tuning run: 5, under by 6.1x. KNOWN_GAPS 11.

**C8. A step down from DeepSeek to Flash-Lite pays back only after 5 to 17 more calls, depending on prefix size (5,000 to 100,000 tokens).**
Confidence: medium (computed from catalog prices and median output; not observed, since no step down to Gemini happened).
Evidence: `runs/D/D-tuning-20261211-0803/switch_check.md`, payback table; DESIGN.md §3.

## Results

**C9. On the tuning set, D solved every task A's first run solved among the 10 graded in both, at about the same cost per solved task.**
Confidence: medium (one run of D, 10 paired tasks; worst-case detectable drop 0.44; A itself varied by 3 tasks between two identical runs, 10/12 and 7/12).
Evidence: RESULTS.md, tuning: D 8/10, A 8/10 on the same 10 tasks (A 10/12 overall); paired difference 0.000 against A's first run, +0.10 against the mean of A's two runs (the figure in RESULTS.md's paired table, which averages every graded trial); cost per passed task D $0.272 against A $0.285 over all of A's graded tuning trials (both runs, 17 passes in 24); A's first run alone was $0.216. Which of the two is lower depends on which A run is used, so the claim is "about the same", not a saving.

**C10. With this pool, routing could not save much, because the effective price gap after caching is about 1.4x, not the listed 4.4x.**
Confidence: medium (A: 24 graded trials over two runs; B: only 8, KNOWN_GAPS 6).
Evidence: RESULTS.md, "Why routing saved nothing here": cached share 97.9% vs 84.7%; $0.111 vs $0.077 per million prompt tokens (A's first run alone: 97.5%, $0.119).

**C11. Most of D's step ups came while the agent was reproducing the bug, and a one-rule change would remove them.**
Confidence: high that the replay undoes the six pre-edit step ups and leaves the two post-edit ones (as predicted before the replay); low that it would keep D's pass rate (not run).
The replay changed 13 of 634 decisions, all downward: the six tasks' step ups (a cheap→mid and a mid→strong decision each, 12) and sigstore's pre-edit step to mid (1), a task that then ended on a provider error.
Evidence: REPLAY.md; `replay/prediction-v0.8.md`; `replay/result-v0.8-D-tuning-20261211-0803.txt`; control 0 changed.

**C12. On the held-out tasks, D's pass rate does not differ detectably from A's.**
Confidence: medium that no large drop occurred; low for anything finer (5 tasks; worst-case detectable drop 0.63).
Evidence: RESULTS.md, held-out (primary view, all 5 tasks). D: 6 of 8 graded trials passed over two runs (`D-heldout-20261211-1515`: 3/3 graded; `D-heldout-20261212-0805`: 3/5, a complete run). Both D failures are tasks A also failed in every run: hermes-webui-330 (A 0/2) and ytmusicapi-909 (A 0/2; the oracle fails it too). Per-task mean D − A = +0.10, inside the ±0.44 stated from tuning ("Do the held-out results fall within the stated uncertainty?", RESULTS.md). On the three tasks D passed, it cost $0.07–0.22 per trial against A's $0.21–0.63 on the same tasks, but D stepped up to DeepSeek on hermes and spent $0.39 failing it; no cost claim is made from 8 trials. fusesoc-776 is also a tuning task (KNOWN_GAPS 5).

**C13. A's model in a different harness (F, mini-swe-agent) solved 6 of 9 graded tuning tasks against Pi's 10 of 12 and 7 of 12; the drop is not detected.**
Confidence: low (one run of F, 9 paired tasks, F − A = −0.11, interval [−0.28, +0.06], detectable drop 0.21 observed, 0.47 worst case).
Evidence: RESULTS.md, tuning, paired differences.

**C14. A sub-task receives a written spec only, not the parent's history, and runs on its own tier.**
Confidence: medium (one demonstration session, not a graded run).
Evidence: `runs/demo/context-integrity-20261212/decisions.jsonl`, the `level: "subtask"` record: `context.receives` is "written spec only (no parent history)", a 596-character spec with task, files, done-when and report-back sections; the caller marked it hard, so it ran on strong while the parent stayed on cheap; the receipt costs it separately (`sub-tasks: 1, $0.0063`). Unit tests cover the spec builder. No graded run used the sub-task tool (KNOWN_GAPS 21).

## Where my weakest claim is weak

C10 is the weakest claim that the recommendation rests on. Its effective-price figures are measured over millions of prompt tokens (17 M for B's 8 graded tuning trials), but B has few graded trials because Gemini's daily quota and overload ended most of them, and the per-task cost comparison with A covers 7 tasks. A full B run could move the 1.4x figure; it would take a gap several times larger to change the conclusion that routing between these two models saves little.

C12 rests on 5 held-out tasks, two of which no configuration passes here, so it says only that no large drop occurred. C2b is stated at low confidence on purpose: the interface claim (C2) and the performance claim are kept apart.
