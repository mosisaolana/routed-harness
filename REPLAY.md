# Policy replay

One policy change, the prediction written before it was replayed, and the result of replaying it over recorded traces.

## The change: policy v0.8 (not adopted)

| | v0.7 (frozen, `final-frozen`) | v0.8 (replayed) |
|---|---|---|
| When failure signals count | Every turn since the task started | Only from the agent's first edit, or from turn 20 if it has not edited by then |
| Floor match | Substring (`auth/` inside `oauth/` also matches) | Path boundary only |

Policy file replayed: `replay/policy-v0.8.yaml`. Everything else in it is identical to `policy/policy.yaml`.

**Why this change.** In D's tuning run under v0.7 (`runs/D/D-tuning-20261211-0803`), D passed 8 of 10 graded tasks for $2.23 over all 12 trials, against A's first run, 10 of 12 for $2.16, so routing saved nothing (per passed task on graded trials only: D $0.272, A $0.285 over both its runs; RESULTS.md). The traces show why. Nine tasks moved to strong. One was a floor. Of the eight moved by failure signals, six stepped up between calls 3 and 10, before the agent had edited any file (their first edits came at calls 11 to 59). At that stage the agent is reading code and running the failing tests to reproduce the bug, so failing tests are expected. Once on strong, the signature guard (POLICY.md rule 11) keeps a task off Gemini for the rest of the turn, so those six tasks never came back down.

**Why it was not adopted.** The held-out list arrived (11 Dec, 14:35 EAT) before v0.8 had been run on any task. The plugin and policy are frozen at the last commit before the list arrived. The held-out runs use v0.7, and v0.8 exists only as this replay.

## Prediction (written before the replay)

Full text: `replay/prediction-v0.8.md`, written at 14:05 EAT on 11 Dec, before the replay was run. It was committed with this report after the held-out list arrived, so its commit time cannot prove the order. The replay output it predicts is also kept as run (`replay/result-v0.8-D-tuning-20261211-0803.txt`). In short:

1. The six pre-edit first step-ups are undone; the two post-edit step-ups (tespy, plopp) stay.
2. Summed next-call cost over the replayed decisions is lower than live.
3. On a re-run of D's 12 tuning tasks, not done, cost per task falls by about 15 to 30%, with pass rate within one task of v0.7.

## How the replay works, and what it cannot show

`node scripts/replay.ts --policy replay/policy-v0.8.yaml traces/D/D-tuning-20261211-0803/*.jsonl`

For each recorded decision, the replay re-runs the plugin's own `decide()` (from `plugin/src`, unchanged) from the same recorded state: signals, cache state, prices, current tier. Two limits follow from that:

- **It measures decisions, not outcomes.** After the first changed decision the real run would have taken a different path: another model, other tool calls, another cost. The replay does not simulate that. Its cost figure is the sum of per-decision next-call estimates.
- **Records before v0.8 carry no first-edit turn.** The replay reads "no edit yet" from the recorded `max_edits_one_file == 0`. Signals from pre-edit turns still inside the 3-turn window just after the first edit cannot be separated; those few decisions keep their live counts.
- The floor change cannot be replayed: records keep the floors already matched, not the task text.

Control: the same traces under the unchanged policy v0.7 give **0 changed decisions** out of 634.

## Result

Under v0.8: **634 decisions in 12 traces, 13 changed, all down.**

| Task | Live (v0.7) | Under v0.8 |
|---|---|---|
| aws/bedrock-agentcore-sdk-279 | call 9 cheap→mid, call 10 mid→strong | stays cheap |
| modelcontextprotocol/python-sdk-1864 | call 2 →mid, call 3 →strong | stays cheap |
| olofk/fusesoc-776 | call 6 →mid, call 7 →strong | stays cheap |
| researchobject/ro-crate-py-248 | call 2 →mid, call 3 →strong | stays cheap |
| tox-dev/sphinx-autodoc-typehints-607 | call 4 →mid, call 5 →strong | stays cheap |
| tox-dev/tox-3683 | call 4 →mid, call 5 →strong | stays cheap |
| sigstore/sigstore-python-1652 | call 3 →mid (provider error ended the task) | stays cheap |
| oemof/tespy-921, scipp/plopp-513 | step up after the first edit | unchanged |

Next-call cost summed over all 634 decisions: live $1.910, v0.8 $1.843 (estimate; per decision, from the same state).

**Against the prediction:**
1. **Held.** The pre-edit step ups of exactly the six predicted tasks were undone (12 decisions: a cheap→mid and a mid→strong in each), plus sigstore's pre-edit step to mid (1 decision; that task's provider error came before any step to strong), 13 in all. The two post-edit step-ups stayed.
2. **Held**, but the difference is small ($0.07). That is expected, because after the changed decision the replay still prices later calls at the live tier.
3. **Not tested.** No task was run under v0.8.

**What the traces suggest about prediction 3 (estimate, not a replay result).** In the six tasks, D made 164 calls on strong before the agent's first edit. They cost $0.53 of those tasks' $1.16. Under v0.8 those calls would have run on Flash-Lite. At Flash-Lite's prices (4.4× cheaper per input token, 1.6× per output token), that is roughly $0.3 to $0.4 less over the 12-task run, about 15% of D's $2.23, at the low end of the predicted range. What it would do to the pass rate is unknown: those calls are the agent's exploration, and how well Flash-Lite explores is shown only by configuration B (RESULTS.md).

## What this means

The replay supports the diagnosis: v0.7's step-up rule reacts to reproduction failures that are part of normal work, and that is the main reason D cost as much as A. It does not show that v0.8 would keep D's pass rate. The next step would be a tuning run of D under v0.8 before any adoption, which the timing of the held-out draw did not allow.
