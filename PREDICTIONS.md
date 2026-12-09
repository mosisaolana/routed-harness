# PREDICTIONS.md

Author: Mosisa Olana

Written Wed 9 Dec 2026, 08:41 AM EAT, before the interim deadline. The probabilities and reasons have not changed since; only the author line and this date line were corrected afterwards.


## What a prediction means here

For each incident, the probability (0 to 1) that **the failure it describes happens in my own runs this week**: the tuning set and the held-out set, in any configuration I run. "Happens" means a decision record, run log or test shows the same mechanism, so that I can list it in `FAILURES.md` on Saturday.

## State of my plugin when I wrote this

Stated plainly, because the reasons below depend on it.

- Not built yet: engines, the switch-cost estimator, trace writing, sub-task routing, `/route`, the receipt and the off-switch (`DESIGN.md`, "Not built yet").
- Written: `POLICY.md` and `policy.yaml` version 0.1. The tier lists and `allowed_models` are still empty because the model pool is not chosen.
- Not run yet: configurations A and B on the tuning set, and any routing test of the plugin. I have no tuning-set numbers.
- Observed so far: Monday's end-to-end Harbor runs (`TRP2_W1_Monday_Notes.md`) and the mid-run model-change test (`MIDRUN_FINDING.md`).
- Machine: 6 GB of memory for WSL, so I run Harbor with one trial at a time (`-n 1`), not the default of four.

## Summary

| Incident | Probability | Short reason |
|---|---|---|
| switch-reasoning-rejected | 0.75 | I saw this failure in my own test, and my step-up rule will switch in the direction that failed |
| four-workers-one-limit | 0.15 | The mechanism needs several processes sharing one limit; I run one trial at a time and my plugin has no limiter |
| floor-not-applied | 0.25 | My floor depends on tier lists that are empty today, and the plugin that applies it is not written |

The spread is deliberate. I know a lot about the first, little reason to expect the second, and a specific weakness for the third.

## 1. switch-reasoning-rejected: 0.75

**What it is.** After a mid-run model change, the next request is refused by the provider and the task fails.

**Reasons for a high number**
- Observed: on 8 Dec a switch from gemini-3.5-flash-lite to gemini-3.5-flash failed on the very next call with HTTP 400 (missing `thought_signature`). The other direction worked. One run per direction (`MIDRUN_FINDING.md`).
- My step-up rule (`policy.yaml`, `step_up`) moves a session from a cheaper tier to a stronger one when failure signals appear. That is the direction that failed. Engines D and E will both do it, on 20 tuning tasks and 20 held-out tasks, so the chance that at least one switch lands on a Gemini pair like the failing one is high.
- Rule 10 (revert after a failed switch) is written but not implemented, so I expect the failure to happen at least once before the revert logic is tested. The rule limits the damage; it does not prevent the first failure.

**Reasons it might not happen**
- My model pool is not chosen. If the pool has no Gemini flash-lite to flash step-up, or the switch happens only at the start of a sub-task with a fresh context, the failure may not appear.
- I tested one pair and one tool call. I do not know whether other pairs or longer histories fail.

## 2. four-workers-one-limit: 0.15

**What it is.** Several processes each limit their own call rate, together exceed the provider's limit, and the provider rejects many calls.

**Reasons for a low number**
- This needs several processes sharing one provider limit. I run one trial at a time (`-n 1`) because of memory, and my plugin has no rate limiter of its own, so there is no per-process limit to add up.
- The rate-limit documentation I found says Gemini limits apply per project, not per key, which is the shared-limit part of the mechanism. That part is documented. The per-process part is my inference, not a documented incident (`interim/SOURCES.md`, M2).

**Reasons it is not near zero**
- Free tiers are tight and I will run many trials, so HTTP 429 errors from a quota are plausible. That would be a related symptom but a different cause. I would only list it under this incident if the logs show more than one process sending at once.
- If time pressure forces me to raise concurrency to 2 to 4 for the held-out runs, this probability would rise to about 0.4. I am assuming I do not.

**What I observed so far:** Monday's failures were HTTP 503 "high demand" outages, not rate limits. They do not support this incident.

## 3. floor-not-applied: 0.25

**What it is.** A rule that should force a careful, strong-tier review is silently not applied, so a sensitive change gets a cheap, shallow one.

**Reasons for a moderate number**
- Specific weakness: my floors (`policy.yaml`, `floors`) point to the `strong` tier, and the `strong` list is empty today. If the tier lookup returns a default instead of an error, the floor silently resolves to nothing. This is the same shape as the incident, and it is exactly the kind of bug a half-built plugin has.
- The policy file is hand-written YAML and I will edit it during tuning. A renamed or mistyped key is plausible, and a missing key reads as a default.
- I will run an injection test on at least five tasks (the Final requires it), so a floor failure has a good chance of being caught in a test if it exists.

**Reasons for not higher**
- Floors only matter for tasks that touch `payments/` or `auth/`. Most SWE-rebench tasks will not, so even a broken floor may never show in the traces.
- The mechanism in the incident (a reader filling a default for a renamed field) comes from schema documentation and not from my plugin. My plugin reads its own file, with no separate writer that could rename a field behind its back (`interim/SOURCES.md`, M1).
- I will write a unit test for the floors before the frozen tag, which should catch a lookup that silently returns nothing.

## What would change these numbers

If I could edit them: a run of the plugin on one tuning task would settle number 1 and number 3 quickly. I will not edit this file after the deadline. On Saturday, `FAILURES.md` will show which of these happened and why, and a miss will be explained there.
