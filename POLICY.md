# Policy

Version: 0.1 (draft, Tue 8 Dec 2026)
File that the plugin reads: `policy/policy.yaml`
Written for a non-engineer at Copperline. If this page and the file disagree, the file is what runs, and that is a bug to report.

## What the policy is

The router has two parts. An **engine** suggests a model and an effort level, with a confidence. The **policy** decides. The engine's answer is advice. The rules below always have the last word, and nothing written in a ticket or task can push a decision below a floor.

## Tiers

Models are grouped into three tiers: **cheap**, **mid** and **strong**. Which model belongs to which tier is set when the model pool is chosen. [open]

## The rules

| # | Rule | What it means in plain words | Why it exists |
|---|---|---|---|
| 1 | Allowed models | Only models listed in the policy file can be used | Keeps cost and data handling predictable |
| 2 | Cost ceiling per task | If a task's estimated cost reaches the ceiling, no step up is allowed | Stops a runaway session from costing a fortune. Value: [open, set after the first priced runs] |
| 3 | Latency target | A switch that is expected to push a call past the target is avoided | Engineers wait on these calls. Value: [open, set after measuring] |
| 4 | Floors | Work touching `payments/` or `auth/` never runs below the **strong** tier | These paths are sensitive. Floors are applied after the engine answers |
| 5 | Step up | Move one tier up when at least 2 failure signals appear within the last 3 turns | A task that looks easy can turn hard. Signals: failed command, failing tests, the same file edited repeatedly, turns without progress. Starting values, tuned only on the tuning set |
| 6 | Step down | Move one tier down after 3 turns in a row with progress and no failure signal | Hard stretches end, and staying on a strong model after that wastes money. Starting value, tuned only on the tuning set |
| 7 | No-switch | Do not switch when the cache is warm and the saving over the next 5 calls is smaller than the cost of the switch | A switch loses the cache, so it can make the next call several times dearer. Starting value |
| 8 | Cheap moments | A switch is allowed without the saving test when the cache is already cold: after an idle gap longer than the cache lifetime, after a compaction, or at the start of a sub-task | The cache is lost anyway, so switching costs nothing extra |
| 9 | Provider errors | A provider error (such as a 503 "high demand") is **not** a sign that the task is hard. It is logged separately and never causes a step up | We saw two outages end runs on Monday. Treating them as difficulty would raise cost for no gain |
| 10 | Failed switch | If the call right after a switch fails, go back to the previous model, log the failure, and do not switch again for 3 turns | On 8 Dec a switch from gemini-3.5-flash-lite to gemini-3.5-flash failed with a 400 error (see `tests/midrun/MIDRUN_FINDING.md`) |
| 11 | Off-switch | One command turns routing off and returns Pi to a single pinned model | Engineers must be able to stop it |

## What the engine can and cannot do

- It **can** suggest a higher tier, within the cost ceiling.
- It **cannot** go below a floor.
- It **cannot** override the no-switch rule or the failed-switch rule.
- If it fails or returns nonsense, the plugin keeps the previous model.

## Changing this policy

Every change gets a new version number and a line here saying what changed and which tuning-set evidence supports it. After the frozen tag on Friday, nothing in this policy changes.

## Open items

- Tier membership and prices of each model (needs the model pool)
- Cost ceiling and latency target values
- Whether the starting values in rules 5, 6 and 7 hold up on the tuning set
