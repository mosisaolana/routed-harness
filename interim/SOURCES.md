# SOURCES.md

Tags: **[docs]** stated in a documentation page found by search; **[observed]** seen in my own logs; **[inferred]** my reasoning, not a documented fact; **[world]** a simplification the world makes; **[brief]** stated in the Week 1 brief.
"Seen in snippet" means I read the part of the page that the search returned, not the whole page. Each page still needs to be opened in full and dated; until then the claim is held at the strength of the snippet.

## M1. A reader pinned to an older schema fills a default for a renamed field (incident 1, floor-not-applied)

- [docs] When a reader's schema has a field with a default and the writer's schema lacks it, the reader fills in the default. [Avro default] [Avro resolution]
- [docs] A field missing from the writer's schema is filled from the reader's schema, not reported as an error, when a default exists. [Avro default]
- [inferred] After a rename, the old field name is missing from new messages, so an old reader silently fills the default and keeps running.
- [world] The policy messages and the writer service in Copperline are invented. The real policy file of my plugin is not in the world yet.
- Not observed in my runs.

## M2. Several processes each limit their own call rate and together exceed the provider's limit (incident 2, four-workers-one-limit)

- [docs] The Gemini API measures limits in requests per minute, tokens per minute and requests per day; exceeding any one gives a rate-limit error. [Gemini limits]
- [docs] Limits apply per project, not per API key, so extra processes or keys share the same limit. [Gemini limits]
- [docs] Exceeding a limit returns HTTP 429 RESOURCE_EXHAUSTED; the documented remedy is to wait and retry or lower the request rate. [Gemini limits]
- [inferred] A limiter inside each worker process counts only its own calls. Four processes at 30 a minute each can send 120 a minute to a provider that allows 60. This follows from the two documented facts above; I found no page that describes it as an incident.
- [observed] Monday's Pi run through Harbor on gemini-3.5-flash-lite ended with intermittent HTTP 503 "high demand" errors (job 2026-12-07__20-11-22). That is overload at the provider, not a rate limit. It shows provider errors are common on the free tier but does not show M2 itself.
- [world] The numbers (60 a minute, 30 per process, four processes) are invented for the simulation.

## M3. A request after a mid-run model change is refused by the provider (incident 3, switch-reasoning-rejected)

- [observed] A model change made during a Pi run took effect at the very next LLM call. Switching from gemini-3.5-flash-lite to gemini-3.5-flash failed with HTTP 400 because a function call in the history was missing a thought signature; the reverse switch (flash to flash-lite) worked. One run per direction. Evidence: `MIDRUN_FINDING.md`, `midrun_test.ts` and the logs named in it.
- [brief] The Week 1 brief states that Pi drops another model's thinking blocks after a switch, and that providers differ in how they format tools and reasoning.
- [inferred] The failure is a mismatch between what the first model produced and what the second model's provider accepts for that history.
- [world] The simulation simplifies this. The observed failure was a missing thought signature on a function call; the world describes it as a reasoning block that the provider refuses. The "one task in four" rate, the three tries and the 11:05 release are invented. The rate at which real sessions hit this failure is not measured.
- This incident rests on one observed behaviour, with one run per direction. I do not claim more than that.

## Considered and dropped: a worker keeps a rotated-out credential (key-rotated-under-us)

- [docs] Providers can rotate a key and keep the old one valid for a grace period (Paddle: 0 seconds to 24 hours; Portkey: at least 30 minutes; Coinbase: up to 30 days). [Paddle rotation] [Portkey rotation] [Coinbase rotation]
- [inferred] A process that loads a key once at start fails after the grace period ends.
- The scenario failed admission three times and is not part of the submission. See `ADMISSION.md`.

## References

- Avro default: Apache Avro issue AVRO-1566. https://issues.apache.org/jira/browse/AVRO-1566 (seen in snippet)
- Avro resolution: Apache Avro specification, schema resolution. https://avro.apache.org/docs/current/specification/ (not yet opened)
- Gemini limits: Google, Gemini API rate limits. https://ai.google.dev/gemini-api/docs/rate-limits (seen in snippet)
- Paddle rotation: Paddle, Rotate API keys. https://developer.paddle.com/api-reference/about/rotate-api-keys (seen in snippet)
- Portkey rotation: Portkey, Rotate credentials. https://portkey.ai/docs/support/rotate-credentials (seen in snippet)
- Coinbase rotation: Coinbase Prime, API key rotation. https://docs.cdp.coinbase.com/prime/rest-api/api-key-rotation (seen in snippet)
