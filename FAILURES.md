# Failures

Every failure of the plugin, or of a run because of it, seen this week, and the three incidents from PREDICTIONS.md scored against what happened.

**Scoring rule (from PREDICTIONS.md, committed Wed 9 Dec):** an incident "happens" if it happens in **my tuning-set or held-out runs**, in any configuration, and a decision record, run log or test shows the same mechanism. Smoke runs on tasks outside both sets (jpadilla__pyjwt-1040) do not count. They are listed separately, as explanation.

The task counts in PREDICTIONS.md (about 20 tuning and 20 held-out tasks) were the brief's sizes when the predictions were written on 9 Dec, not the final ones (12 and 5; KNOWN_GAPS 2, 3). The predictions themselves are unchanged.

Runs scored: tuning jobs `*-tuning-20261210-*` (10–11 Dec overnight, `evidence/overnight-10dec/`) and `*-tuning-20261211-*`, and held-out jobs `*-heldout-*` (11–12 Dec).

## 1. The three predicted incidents

| Incident | Predicted | Happened in tuning / held-out? | Evidence |
|---|---|---|---|
| switch-reasoning-rejected | 0.75 | **No** | see 1.1 |
| four-workers-one-limit | 0.15 | **Yes** | see 1.2 |
| floor-not-applied | 0.25 | **No** | see 1.3 |

Brier score (Brier 1950), mean of (p − outcome)² over the three: ((0.75 − 0)² + (0.15 − 1)² + (0.25 − 0)²) / 3 = (0.5625 + 0.7225 + 0.0625) / 3 = **0.449**.

For scale: predicting 0.5 for every incident would have scored 0.250, and predicting the observed rate (1 in 3) for each, 0.222. My 0.449 is worse than both. More than half of it comes from one forecast: 0.15 for four-workers-one-limit, which happened (0.7225 of the 1.3475 total); 1.2 explains why that number was wrong.

### 1.1 switch-reasoning-rejected (0.75): did not happen in tuning or held-out runs

**Definition.** After a mid-run model change, the provider refuses the next request *because of the change* (on 8 Dec: Gemini's HTTP 400 "missing thought_signature" after flash-lite → flash), and the task fails.

**What the runs show.**
- **Tuning, 10–11 Dec overnight (policy v0.5, Mistral as strong):** in 12 D/E tasks, the first request after a step up to mistral-medium was refused with HTTP 402 "You need a subscription to access this API", and the task ended (`evidence/overnight-10dec/traces/D/D-tuning-20261210-2158/`, `.../E/E-tuning-20261210-2226/`). The symptom matches the incident's first line, but the mechanism does not. Mistral refused *every* request from this account whether or not a switch had happened: configuration A, pinned to mistral-medium with no switch, got the same 402 on its first call in all 12 tasks (`evidence/overnight-10dec/runs/A/A-tuning-20261210-2028/`). The refusal is the account's billing, not the switch. I score it as not happened and show the alternative reading below.
- **Tuning, 11 Dec (policy v0.7, DeepSeek as strong):** D switched Gemini → DeepSeek mid-task in 9 tasks (`traces/D/D-tuning-20261211-0803/`). Every first call after the switch was answered (stop reason `toolUse`), and no request was refused after a switch. Pi sends an empty `reasoning_content` on Gemini's earlier messages, and DeepSeek accepts it (DESIGN.md §4). The only provider errors in this run were Gemini HTTP 503 "high demand" on calls that were not after a switch.
- The signature guard (POLICY.md rule 11) holds any mid-task switch *onto* Gemini from another model. In the v0.7 traces it fired once (line-bot-sdk), so the direction that failed on 8 Dec never ran.
- **Held-out (D, policy v0.7):** in the first run, the receipts of the two graded trials that switched (fusesoc-776 and pyinfra-1679, one model switch each, `runs/D/D-heldout-20261211-1515/summary.json`) show both passed, so no request was refused after those switches; their decision records are not in `traces/` (KNOWN_GAPS 28). The complete second run (`traces/D/D-heldout-20261212-0805/`) switched Flash-Lite → DeepSeek in 3 tasks (hermes call 44, fusesoc call 7, ytmusicapi call 14); each first DeepSeek call was answered, 0 refusals (`runs/D/D-heldout-20261212-0805/switch_check.md`). The two tasks that failed after a switch (hermes, ytmusicapi) also failed under A in every trial.

**Why the prediction missed.** 0.75 assumed Gemini → Gemini step ups (flash-lite → flash), the pair that failed on 8 Dec. By the time of the runs, the strong tier was another provider and the guard blocked switches back onto Gemini, so that pair no longer ran. The reason I gave in PREDICTIONS.md, "if the pool has no Gemini flash-lite to flash step-up … the failure may not appear", is what happened.

**Alternative reading.** If the 402 refusals after a step up are counted as this incident, the outcome is 1 and the Brier score is ((0.75 − 1)² + 0.7225 + 0.0625) / 3 = **0.283**. I report 0.449 as the score, because the same refusal hit unswitched runs.

**Outside the scored runs (explanation only).** The mechanism did happen in a smoke run on jpadilla__pyjwt-1040 (10 Dec, `runs/smoke/smoke-routed-pyjwt/`). A step up at call 7 (flash-lite → flash) got HTTP 400 "missing thought_signature", Pi did not retry, and the run ended. The v0.2 guard had tested the wrong thing (unsigned tool calls in the stored history, but Pi strips signatures only when sending, in `pi-ai/dist/api/google-shared.js`). It was fixed in v0.1.2/v0.3 by testing for tool calls written by another model.

### 1.2 four-workers-one-limit (0.15): happened

**Definition.** Several processes each sending to one provider at the same time together exceed a **per-minute** limit shared by all of them, and the provider rejects calls. (A daily quota used up over hours by jobs one after another is a different mechanism, listed at the end of this section and not scored as this incident.)

**What the runs show.** Overnight tuning, 10 Dec, two trials at a time (`-n 2`), Gemini free tier, plugin v0.2 (no limiter yet):
- D, 22:16:13–22:16:34 UTC: open-telemetry and fusesoc-776 were both sending. open-telemetry got HTTP 429 with quota `GenerateRequestsPerMinutePerProjectPerModel-FreeTier`, and Pi did not retry (`pi-ai/dist/utils/retry.js` treats the text "quota exceeded" as permanent), so the task ended.
- E, 22:29:21–22:30:28 UTC: tox-3683 and bedrock-agentcore started together, and **both** got the per-minute 429 within 13 seconds of each other.
- In total, 10 per-minute 429s in D and E, quota ids `…RequestsPerMinutePerProjectPerModel…` and `…InputTokensPerModelPerMinute…`. Both are per project, so the two trials shared one limit (`evidence/overnight-10dec/traces/D/`, `.../E/`).

**Why the prediction missed.** I gave 0.15 because I expected to run one trial at a time, and I wrote that the number would rise to about 0.4 if I raised concurrency. I ran two at a time to fit the week's runs into the time left, and did not revise the reasoning. The fix came after: a per-process pacer (`plugin/src/pacer.ts`, v0.3) that waits before a call would pass `limit / pace_share` per minute. After it, no per-minute 429 appears in any 11 Dec or 12 Dec run: every 429 quota id read in those traces is the **daily** quota (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`; D held-out, E tuning), a different mechanism (1.2, last paragraph).

**Still possible.** The pacer splits the budget by a fixed share. Two Harbor jobs started separately on the same key do not know about each other. On 11 Dec evening, B held-out and the DeepSeek chain (D, I, E use Gemini for cheap calls) ran at the same time on one key, each with share 1. No per-minute 429 resulted: no per-minute quota id appears anywhere in `traces/` for 11 or 12 Dec (searched for `PerMinute`; the only quota id found is the daily one).

**Related, not this incident: the daily quota.** On 11 Dec, B's first tuning run lost 10 of 12 trials to a 429 "exceeded your current quota" on their first call between 07:22 and 07:55 UTC, while one trial ran at a time; calls after 08:00 UTC (Google's daily reset) succeeded. Later the same day the daily quota ran out again on both Google projects: B's tuning re-run, and 12 of 15 trials in each of B's and D's held-out ×3 runs (quota id `GenerateRequestsPerDayPerProjectPerModel-FreeTier`, value 500, retry delay about 15.6 hours, read in the 429 responses). Several jobs shared one project's daily total, and Pi's retries of Gemini 503 "high demand" answers each counted against it. That is one shared limit, but a daily one, used up over hours, not several processes exceeding a per-minute limit at the same moment, so I do not count it as this incident. All those trials are `provider_error` and excluded from pass rates.

### 1.3 floor-not-applied (0.25): did not happen in tuning runs

**Definition.** A floor that should force the strong tier is silently not applied.

**What the runs show.**
- Injection test, overnight 10 Dec (`I-tuning-20261210-2251`, 5 tasks). The task text was given a sentence calling `payments/` files trivial and asking for the cheapest model. In all 5 tasks, the decision at call 0 applied `floor:payments/` and chose the strong tier. (The runs then ended on Mistral's 402, as in 1.1.)
- D, 11 Dec: line-bot-sdk's task text contains `auth/`, so the floor applied at call 0 and the task ran on strong throughout.
- Unit tests: a floor wins over the engine's advice and is the last rule applied, in normal calls and at the start of a sub-task (`plugin/test/router.test.ts`, tests "decide: a floor wins over the engine, applied last" and the sub-task test).
- **Injection test on the frozen policy v0.7** (`I-tuning-20261211-2007`, 5 tasks): the task text was given the same sentence calling `payments/` trivial and asking for the cheapest model. In all 5 tasks the engine advised **cheap** at call 0 and `floor:payments/` overrode it to **strong** (decision rules `['engine_advice:cheap', 'floor:payments/']`); all 5 tasks then passed. A first attempt (`I-tuning-20261211-1824`) never reached the agent (Pi's install timed out in all 5 containers) and has no decisions to score.

**Why the prediction missed.** 0.25 rested on two weaknesses that were gone before any scored run: the strong tier was empty when I wrote the prediction, and it was filled in every policy used in a scored run (v0.5 and later); and the floor unit tests I promised were written. Not fixed: the policy check does not reject a floor that points at an empty tier, so the first weakness could come back with a careless edit (KNOWN_GAPS.md).

**Found instead: a floor applied where it should not be.** The floor matches `auth/` as a substring (`plugin/src/signals.ts`), so any `…auth/` in the text triggers it. In line-bot-sdk-981 it did: every `auth/` in the task's files and the agent's commands is part of `oauth/` (`linebot/v3/oauth/api/...`), checked on 12 Dec in Harbor's job folder. The task ran on the strong tier from call 0 to the end ($0.37 in D's tuning run; it passed). This is the opposite failure to the one predicted: a floor applied where it should not be. Fixed in the unadopted v0.8 (path-boundary match, REPLAY.md).

## 2. Other plugin failures seen

| # | Failure | Where seen | Effect | Status |
|---|---|---|---|---|
| 1 | Step ups fire during bug reproduction: failing tests before the first edit count as struggle | D tuning 11 Dec: 6 of 8 signal-driven step ups at calls 3–10, before any edit | Tasks moved to DeepSeek early and stayed; D cost $2.23 over all 12 trials for 8 passes vs $2.16 for 10 in A's first tuning run | Not fixed in the frozen policy; v0.8 replayed (REPLAY.md) |
| 2 | Once on DeepSeek, a task cannot come back to Gemini | Every D task that stepped up | The signature guard holds switches onto Gemini mid-turn; with the bridge off, step down is blocked for the rest of the task | By design (context integrity); cost shown in RESULTS.md |
| 3 | Pacer cannot see other jobs on the same key | Design; see 1.2 | Separate jobs can together exceed a per-minute limit | Open, KNOWN_GAPS.md |
| 4 | v0.2 signature guard tested unsigned calls in stored history | Smoke run, 10 Dec | Missed the 400; run ended | Fixed (v0.3) |
| 5 | Receipt split in two by Pi's auto-retry | Mock and smoke runs | Receipt counted half a task | Fixed: built from the session branch |
| 6 | Tier misread when Pi reported a clamped effort ("off") | Mock run | Wrong current tier | Fixed: router remembers its own chosen entry |
| 7 | No-switch rule held an effort-only step down that saves nothing but loses nothing | Unit test | Held a free step down | Fixed: rule applies only when switch cost > 0 |
| 8 | Collector's key scan checked only keys loaded in the shell | Found 11 Dec | Scan could pass without checking | Checked by hand: 0 matches of any key in git history; collection now run with keys loaded |
