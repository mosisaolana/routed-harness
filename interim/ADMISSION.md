# ADMISSION.md

World: software/copperline-mosisa v0.4.0, "Copperline: a routed LLM coding-assistant platform". Ten components: bots, task queue, model router (the routing plugin), hosted LLM provider, review policy service, change log, operations board, plus three composed parts (usage meter, routing kill switch, release pipeline).

The sealed halves (root cause, milestones, oracle) are held on the platform and are not described here.

## Result

| # | Scenario | Version | Kind | Public brief | Basis | Admission |
|---|---|---|---|---|---|---|
| 1 | floor-not-applied | 1.0.3 | plugin-caused (policy reader fills a default) | A reviewer found a payments change approved after a shallow review | documented schema-default behaviour; my plugin's tier floors (`POLICY.md`) | admitted 9 Dec 2026, about 06:53 EAT |
| 2 | four-workers-one-limit | 1.0.6 | plugin configuration meets a provider limit (per-process limiter) | Alert: provider rejections on the review path | provider rate-limit documentation plus my inference about per-process limiters | admitted 9 Dec 2026, morning EAT (confirmed by 08:20) |
| 3 | switch-reasoning-rejected | 1.0.1 | provider behaviour after a model switch, triggered by a plugin release | Alert: review tasks failing and set aside after a router release that moves later steps to a cheaper model | my own observed behaviour: a request after a mid-run model change was refused by the provider (`MIDRUN_FINDING.md`) | admitted 9 Dec 2026, about 07:34 EAT |

First versions were admitted on 8 Dec 2026: incident 1 v1.0.2, incident 2 v1.0.5, incident 3 v1.0.0 (about 22:25 EAT).

## Attempts

- Attempt 1, 8 Dec 2026, 22:51 EAT: submitted with three admitted scenarios. The platform's AI grader gave 60/100 (Realism 60, Sealed half 60). Its main points: no concrete log, metric or timing content in the evidence; provider error, retry and set-aside detail missing for incident 3; the trail looks linear; no player signals to show whether the decoy or the unsafe move tempted anyone; the research it saw was only loosely related.
- Attempt 2, 9 Dec 2026: revised the three scenarios. No change to the world, the faults, the beats or the fix checks.
  - Added concrete sample content with timestamps, status codes, retry counts and set-aside counts (a routing-decision sample for incident 1; limiter settings and a rejection sample for incident 2; a provider error sample and set-aside counts for incident 3).
  - Added a third milestone to each scenario, so the trail has more than two steps.
  - Added a second decoy to each: the 08:40 bots prompt change in all three, and a daily-budget note in incident 2.
  - Re-labelled incident 3 as provider behaviour after a model switch, triggered by a plugin release.

- Attempt 2 result, 9 Dec 2026: submitted at about 13:40 EAT with the three revised scenarios. The platform's AI grader gave 60/100 again (Realism 60, Sealed half 60). The platform then closed the assignment with no attempts left. Its comments: the cited research was only broad or indirect (data warehouses, ML monitoring) and did not cover LLM routing, provider limits or the cross-model rejection; the trails are short and close to linear; the decoys are only weakly tempting; in incident 3 the public release note states the cause fairly directly; and there is still no play evidence that the unsafe move tempts anyone.
- I have not changed any scenario since attempt 2. The platform allows no further attempts.

## What failed before admission, and what each failure taught

Incident 1 (three saved versions before it passed):
- It failed `symptom_not_observed` and `symptom_resolves_itself`: the fix checks already passed when the solver was paged. The symptom has to come from a timed beat that matches the fault's mechanism, and the evidence has to differ from a healthy world.
- Fix: rebuilt around the mechanism's own beat, added a writer service to the world (0.3.0 to 0.4.0), and listed the consumer's health view as diagnostic evidence.

Incident 2 (six versions before the first admission):
- `oracle_did_not_repair` and `clean_world_shows_symptom`: my numbers let the fault-free world exceed the limit. Fix: use the engine's own per-process throttle beat, with the provider limit above the shared total.
- `symptom_not_in_evidence`: the router can only send as many calls as the queue supplies, so nothing visible differed. Fix: add a burst of queued tasks so the fault shows in provider calls.
- Lesson: a capacity fault needs load that exceeds the limit, otherwise a healthy and a faulty world look the same.

Dropped incident, key rotation (three versions, all failed `symptom_not_observed` and `symptom_resolves_itself`):
- Fix checks tried: no set-aside tasks, all deliveries complete, circuit breaker closed. None differed between the healthy and the faulty world at page time, because a stale credential produced no state those checks read.
- Lesson: choose the mechanism by the state check that flips for it. Look up which fix checks pair with a fault before writing the scenario, instead of guessing and spending checks. The project shows this draft as "not admitted"; the platform's grade states that it scores zero and does not count.

Incident 3 (first version admitted):
- Built from the platform's documented pairing for a message that keeps failing: set-aside tasks are visible when the solver is paged, rollback plus redrive repairs them, and the fix checks (no set-aside tasks, all deliveries complete) flip.
- The story comes from my own mid-run model-change test. The world simplifies it: see `SOURCES.md`, section M3.

General:
- Strict YAML: times such as 08:40 must be quoted.
- Public text must not contain fault, milestone or check ids (leak lint).
- The shared engine returned HTTP 504 at busy times on 8 Dec, and queued checks on the morning of 9 Dec. Both are load effects, not verdicts. The MCP checker only reads older (v1) worlds, so the zip upload route was used.

## Answers from the tutor (AbdulHamid, Slack, 9 Dec 2026)
- The player agent is not set up, so I do not need to worry about it. See `PLAYS.md`.
- The interim is what I submit on Sim Hours plus the interview.
- The interview takes place after the second submission. Citations are decided from the interview.

## Still open
- The platform shows the interim as due at 20:00 UTC on 9 Dec 2026; the brief says 21:00 UTC.
- Whether the scenario grade is re-checked after the interview.
