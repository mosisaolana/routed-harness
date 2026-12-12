# Policy

Version: 0.7 (written Fri 11 Dec 2026; frozen at tag `final-frozen` and used in every scored run. The word "draft" in the header comment of `policy/policy.yaml` is part of the frozen file and is left as it is.)
File that the plugin reads: `policy/policy.yaml`
Written for a non-engineer at Copperline. If this page and the file disagree, the file is what runs, and that is a bug to report.

## What the policy is

The router has two parts. An **engine** suggests a model tier, with a confidence. The **policy** decides. The engine's answer is advice. The rules below always have the last word, and nothing written in a ticket or task can push a decision below a floor.

## Tiers

Work is grouped into three tiers. A tier is a model **and** a reasoning effort:

| Tier | Model | Effort | Note |
|---|---|---|---|
| cheap | gemini-3.5-flash-lite (Google) | low | Where every task starts |
| mid | gemini-3.5-flash-lite (Google) | high | The first step up changes only the effort, so the model's cache and its "thought signatures" are kept. *(Measured after the freeze: on Gemini the cache is not kept: 0 cached tokens on the first call after every effort change; KNOWN_GAPS 11.)* |
| strong | deepseek-v4-pro (DeepSeek) | high | Configuration A, the baseline every result is compared with. "high" is what Pi's default effort becomes on this model |

The strong model costs 4.4 times the cheap one per input token, which is most of an agent's bill, and 1.6 times per output token (Pi's catalog prices). The cheap model runs on Gemini's free tier; DeepSeek is pay-as-you-go with a $10 prepaid cap (topped up once more on 11 Dec, about $15 in total; KNOWN_GAPS 7). Mistral was tried first: its free plan does not include the API.

When a tier is empty, a step moves to the next tier that has a model.

## The rules

| # | Rule | What it means in plain words | Why it exists |
|---|---|---|---|
| 1 | Allowed models | Only models listed in the policy file can be used | Keeps cost and data handling predictable |
| 2 | Cost ceiling per task | If a task's cost so far (including its sub-tasks) reaches **$0.50**, no step up is allowed | Stops a runaway session from costing a fortune. Starting value, to be checked against the A and B tuning runs before the freeze |
| 3 | Latency target | A step up onto a model whose calls in this task have taken more than **120 seconds** (median) is held. A model not used yet in the task is not held | Engineers wait on these calls. Starting value, to be checked against the A and B tuning runs |
| 4 | Floors | Work touching `payments/` or `auth/` never runs below the **strong** tier. A floor applies when a tool call touches the path or the task text names it | These paths are sensitive. Floors are applied last, after every other rule |
| 5 | Step up | Move one tier up when at least 2 failure signals appear within the last 3 turns | A task that looks easy can turn hard. Signals: failed command, failing tests, the same file edited 3+ times in the window, a turn that only repeats earlier tool calls. Starting values, tuned only on the tuning set |
| 6 | Step down | Move one tier down only after 3 turns in a row with progress (a successful edit or passing tests) and no failure signal | Hard stretches end, and staying on a strong model after that wastes money. Starting value |
| 7 | No-switch | A step down that changes the model is skipped when the cache is warm and the saving over the next 5 calls does not cover the cost of losing the cache. A change of effort only keeps the cache, so this rule does not hold it | A model switch loses the cache, so it can make the next call several times dearer. Applies to step downs only: a step up is about getting the task done, not saving money. Starting value |
| 8 | Cheap moments | A switch is allowed without the saving test when the cache is already cold: after an idle gap longer than the cache lifetime, after a compaction, or at the start of a sub-task | The cache is lost anyway, so switching costs nothing extra |
| 9 | Provider errors | A provider error (such as a 503 "high demand") is **not** a sign that the task is hard. It is logged separately and never causes a step up. A retry stays on the model that failed | We saw outages end runs on Monday. Treating them as difficulty would raise cost for no gain |
| 10 | Failed switch | If the call right after a switch fails, go back to the previous model, log the failure, and do not switch again for 3 calls | On 8 Dec a switch from gemini-3.5-flash-lite to gemini-3.5-flash failed with a 400 error (see `tests/midrun/MIDRUN_FINDING.md`) |
| 11 | Thought signatures | When the router switches between two Gemini models in the middle of a task, Pi removes the "thought signature" from the earlier tool calls, and Gemini then refuses the next request. With the bridge off (the default since v0.4), the **guard** holds a mid-task switch onto a Gemini model from another model, until a safe point (a new task, a sub-task, after a compaction or an idle gap). Leaving Gemini mid-task, for example to Mistral, is allowed. The **bridge**, an option, would instead fill each missing signature with the placeholder Google documents for this case; it is off because it changes the outgoing request | Seen twice: 8 Dec in the mid-run test, and 10 Dec in the first Harbor run, where a step up at call 7 ended the task with this error. Google warns the placeholder can lower model quality, so whether it costs pass rate is measured, not assumed |
| 12 | Sub-tasks | The agent may hand a self-contained piece of work to a fresh worker with a written spec (task, files, when it is done). The worker sees only that spec. Its tier is chosen by the same rules, at a moment when there is no cache to lose; floors and the cost ceiling still apply | A fresh context is the cheapest moment to use a different model |
| 13 | Pacing | Before each request, the router checks how many tokens and requests this model has been sent in the last minute. If this request would go over the model's free limit, it waits until it fits. The wait is recorded and kept out of the latency figures | On 10 to 11 Dec every Gemini trial ended on a 429 "too many tokens per minute" error. Pi treats that error as permanent and stops the run, so the router must not cause it. Limits are 80% of those AI Studio shows, divided by the number of trials running at once |
| 14 | Off-switch | `/route off` (or `ROUTER_OFF=1` for non-interactive runs) returns Pi to a single pinned model: `baseline_model` | Engineers must be able to stop it |

## What the engine can and cannot do

- It **can** suggest a higher tier, within the cost ceiling.
- It **cannot** go below a floor.
- It **cannot** override the no-switch, failed-switch or signature rules.
- A step down it suggests only happens once rule 6 is met.
- If it fails or returns nonsense, the plugin keeps the current tier and logs the error.

## Changing this policy

Every change gets a new version number and a line here saying what changed and which tuning-set evidence supports it. After the frozen tag on Friday, nothing in this policy changes.

| Version | Date | Change | Evidence |
|---|---|---|---|
| 0.1 | 8 Dec | First draft, rules 1–11 | Design only |
| 0.7 | 11 Dec | Strong model: deepseek-v4-pro at "high" (Pi's default effort on it); baseline deepseek-v4-pro | Overnight runs of 10 to 11 Dec: Mistral API refused every request (402, free plan has no API access) |
| 0.6 | 11 Dec | Pacing rule and limits for the Gemini models | Overnight tuning jobs of 10 to 11 Dec: Gemini 429 per-minute quota errors, which Pi 1.8.0 does not retry (pi-ai dist/utils/retry.js) |
| 0.5 | 10 Dec | Tiers are model and effort: mid = flash-lite at high effort. Cost ceiling $0.50 and latency target 120 s (starting values). Sub-task rule. No-switch rule applies only to changes that lose the cache | Brief: "Is changing effort cheaper than changing model?"; mock end-to-end runs showed an effort-only step down held by a $0 "saving" |
| 0.4 | 10 Dec | Pool: gemini-3.5-flash-lite (cheap) and mistral-medium-latest (strong, configuration A); baseline_model mistral-medium-latest; signature bridge off by default | Free tiers only: Gemini Flash is limited to 5 requests a minute on the free tier (AI Studio, 10 Dec); the bridge rewrites the outgoing request outside sub-tasks |
| 0.3 | 10 Dec | Rule 11 rewritten: guard now tests for tool calls written by another model (the real cause, read in Pi's Google provider); signature bridge added and on by default | Harbor smoke run `runs/smoke/smoke-routed-pyjwt`, call 7: HTTP 400 missing thought_signature after a step up; the v0.2 guard did not fire |
| 0.2 | 9 Dec | Test pool filled (one provider); `baseline_model`, `start_tier`, `same_file_edit_limit`, `cache_lifetime_seconds_default`; rule 7 limited to step downs; rule 11 signature guard added; floors also read from the task text; off-switch env var | 8 Dec mid-run finding; plugin unit and mock tests. No tuning-set runs yet |

## Open items

These were open when version 0.7 was written. Nothing in the policy changed after the frozen tag; what the runs later showed about each is in KNOWN_GAPS.md (2, 11, 13, 17, 20).


- Second provider and final tier membership
- Cost ceiling and latency target values
- Gemini's cache lifetime (300 s is a guess)
- Whether the signature bridge lowers pass rate (compare bridge on and off on the tuning set)
- Whether the starting values in rules 5, 6 and 7 hold up on the tuning set
