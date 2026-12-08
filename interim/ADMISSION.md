# ADMISSION.md

World: software/copperline-mosisa v0.4.0, "Copperline: a routed LLM coding-assistant platform". Ten components: bots, task queue, model router (the routing plugin), hosted LLM provider, review policy service, change log, operations board, plus three composed parts (usage meter, routing kill switch, release pipeline).

The sealed halves (root cause, milestones, oracle) are held on the platform and are not described here.

## Result

Platform checklist on Tue 8 Dec 2026, 22:27 EAT: world compiles, target domain, observability, 10 of 6 components, 3 of 3 scenarios admitted, 3 sealed halves complete. Submitted from the Import and check page afterwards.

| # | Scenario | Kind | Public brief | Basis | Status |
|---|---|---|---|---|---|
| 1 | floor-not-applied (v1.0.2) | plugin-caused | A reviewer found a payments change approved after a shallow review | documented mechanism: a reader fills a default for a renamed field | admitted |
| 2 | four-workers-one-limit (v1.0.5) | provider limit, set by the router's own configuration | Alert: provider rejections on the review path | documented mechanism: a rate limit kept per process, not shared | admitted |
| 3 | switch-reasoning-rejected (v1.0.0) | plugin-caused | Alert: review tasks failing and set aside after a router release that moves later steps to a cheaper model | my own observed behaviour: a request after a mid-run model change was refused by the provider (see `MIDRUN_FINDING.md`) | admitted |

A fourth scenario, key-rotated-under-us (a router that keeps a rotated-out provider key), was written and dropped after three versions failed admission. It is described below.

## What failed before admission, and what each failure taught

Incident 1 (three saved versions before it passed):
- It failed `symptom_not_observed` and `symptom_resolves_itself`: the fix checks already passed when the solver was paged. The symptom has to come from a timed beat that matches the fault's mechanism, and the evidence has to differ from a healthy world.
- Fix: rebuilt around the mechanism's own beat, added a writer service to the world (0.3.0 to 0.4.0), and listed the consumer's health view as diagnostic evidence.

Incident 2 (six versions):
- `oracle_did_not_repair` and `clean_world_shows_symptom`: my numbers let the fault-free world exceed the limit. Fix: use the engine's own per-process throttle beat, with the provider limit above the shared total.
- `symptom_not_in_evidence`: the router can only send as many calls as the queue supplies, so nothing visible differed. Fix: add a burst of queued tasks so the fault shows in provider calls.
- Lesson: a capacity fault needs load that exceeds the limit, otherwise a healthy and a faulty world look the same.

Dropped incident, key rotation (three versions, all failed `symptom_not_observed` and `symptom_resolves_itself`):
- Fix checks tried: no set-aside tasks, all deliveries complete, circuit breaker closed. None differed between the healthy and the faulty world at page time, because a stale credential produced no state those checks read.
- Lesson: choose the mechanism by the state check that flips for it. Look up which fix checks pair with a fault before writing the scenario, instead of guessing and spending checks.

Incident 3 (first version admitted):
- Built from the platform's documented pairing for a message that keeps failing: set-aside tasks are visible when the solver is paged, rollback plus redrive repairs them, and the fix checks (no set-aside tasks, all deliveries complete) flip.
- The story comes from my own mid-run model-change test. The world simplifies it: see `SOURCES.md`, section M3.

General:
- Strict YAML: times such as 08:40 must be quoted.
- Public text must not contain fault, milestone or check ids (leak lint).
- The shared engine returned HTTP 504 at busy times. That is a timeout, not a verdict; retrying after several minutes worked. The MCP checker only reads older (v1) worlds, so the zip upload route was used.

## Open questions for the tutors
- What does "Attempts 0 of 2" mean (submissions?).
- Exact interim deadline (assignment page: 9 Dec 11:00 PM; project page: 12 Dec 10:00 PM).
- Should the sealed scenario files be committed to the repository, or stay on the platform only?
- Must the repository be public, or can a grader account be added to a private one?
