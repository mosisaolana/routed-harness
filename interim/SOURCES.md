# SOURCES.md

For each mechanism: what is documented, where I saw it myself, and what the world simplifies. Sources are cited by alias in square brackets, for example [Gemini limits]. The full references, with the date I read each page, are at the end.

Tags: **[docs]** stated in a documentation page; **[observed]** seen in my own logs and runs; **[inferred]** my reasoning, not a documented fact; **[world]** a simplification the world makes; **[brief]** stated in the Week 1 brief.

How strongly each source was read is stated in the references: "read in full" means I opened the page and read it on the date given; "excerpt" means I read the part of the page that a search returned and have not read the rest.

## M1. A reader on an older schema fills a default for a field that is missing from new messages (incident 1, floor-not-applied)

- [docs] In Avro, a field default is meant to fill a field that is in the reader's schema but missing from the writer's schema when data is read. [Avro default]
- [docs] The specification says a field default is used only when reading data that lacks the field, for schema evolution. [Avro spec]
- [inferred] If a policy message renames a field, an old reader never sees the old name, so it silently fills the default and keeps running. A default that is weaker than the intended rule makes the failure quiet.
- [world] The policy messages and the writer service in Copperline are invented. The real policy file of my plugin (`policy/policy.yaml`) is not in the world, and its tier lists are still empty.
- Not observed in my own runs. I hold this mechanism at the strength of the documentation plus my reasoning.

## M2. Several processes each limit their own call rate and together exceed the provider's shared limit (incident 2, four-workers-one-limit)

- [docs] Gemini API limits are measured in requests per minute, tokens per minute and requests per day, and some models have further limits. [Gemini limits]
- [docs] The limits apply per project, not per API key, so processes or keys inside one project share the same limit. [Gemini limits]
- [docs] Exceeding a spend-based limit returns HTTP 429 RESOURCE_EXHAUSTED, and the page recommends waiting and retrying or lowering the request rate. [Gemini limits]
- [inferred] A limiter inside each worker counts only its own calls. Four processes held to 30 a minute each can send 120 a minute to a provider that allows 60. This follows from the documented shared scope above. I found no page that describes it as an incident.
- [observed] Monday's Pi run through Harbor on gemini-3.5-flash-lite ended with intermittent HTTP 503 "high demand" errors (job 2026-12-07__20-11-22; see `interim/TRP2_W1_Monday_Notes.md`). That is provider overload, not a rate limit. It shows that provider errors happen in practice but does not show M2 itself.
- [world] The numbers (60 a minute at the provider, 30 per process, four processes, a burst of 300 queued tasks) are invented for the simulation.

## M3. A request after a mid-run model change is refused by the provider (incident 3, switch-reasoning-rejected)

- [observed] A model change made during a Pi run took effect at the very next LLM call. Switching from gemini-3.5-flash-lite to gemini-3.5-flash failed with HTTP 400 because a function call in the history had no thought signature. The reverse switch, flash to flash-lite, worked. One run per direction. Evidence: `tests/midrun/MIDRUN_FINDING.md`, `tests/midrun/midrun_test.ts` and the two logs in `tests/midrun/`.
- [docs] A thought signature is an encrypted representation of the model's reasoning, passed back so the model can keep its reasoning across steps. For Gemini 3 and later models, a missing required signature on a function call gives a 400 error. Gemini 2.5 treats the signature as optional. [Gemini signatures]
- [docs] Google's Vertex documentation says thought signatures are compatible only with the model family and tier that produced them, and gives the example that Flash-Lite cannot process thoughts from Flash or Pro. [Vertex signatures]
- [brief] The Week 1 brief says Pi drops another model's thinking blocks after a switch and that providers differ in how they format tools and reasoning.
- [inferred] The failure is a mismatch between what the first model put in the history and what the second model's provider accepts for that history.
- Direction caveat: the Vertex example says Flash-Lite cannot process Flash thoughts, which would predict trouble for flash to flash-lite. I observed the opposite: flash-lite to flash failed and flash to flash-lite worked. The documentation therefore supports the general mechanism (signatures tied to model family and tier, 400 on a missing one) but does not explain the direction I saw. I report the direction as an observation and do not claim a rule.
- [world] The simulation simplifies this. The observed failure was a missing thought signature on a function call; the world describes it as a reasoning block that the provider refuses. The "one task in four" rate, the three tries and the 11:05 release are invented. The rate at which real sessions hit this failure is not measured.
- This incident rests on one observed behaviour with one run per direction. I do not claim more than that.

## Considered and dropped: a worker keeps a rotated-out credential (key-rotated-under-us)

- [docs] Providers can rotate a key and keep the old one valid for a grace period (Paddle: 0 seconds to 24 hours; Portkey: at least 30 minutes; Coinbase: up to 30 days). [Paddle rotation] [Portkey rotation] [Coinbase rotation]
- [inferred] A process that loads a key once at start fails after the grace period ends.
- The scenario failed admission three times and is not part of the submission. See `ADMISSION.md`.

## References

Dates are the day I read the page. All reading was done on 9 December 2026 unless stated.

- Avro default: Apache Avro issue AVRO-1566, field default values. https://issues.apache.org/jira/browse/AVRO-1566 (excerpt, 9 Dec 2026)
- Avro spec: Apache Avro specification 1.11.1, schema declaration and resolution. https://avro.apache.org/docs/1.11.1/specification/ (excerpt, 9 Dec 2026; I have not read the full resolution section)
- Gemini limits: Google, Gemini API rate limits. https://ai.google.dev/gemini-api/docs/rate-limits (read in full, 9 Dec 2026, from a stored copy of the page dated 2 Nov 2026; the page shows no update date)
- Gemini signatures: Google AI Studio, Thought signatures. https://aistudio.google.com/docs/thought-signatures (read in full, 9 Dec 2026; the page shows no update date)
- Vertex signatures: Google Cloud, Thought signatures. https://docs.cloud.google.com/vertex-ai/generative-ai/docs/thought-signatures (excerpt, 9 Dec 2026)
- Paddle rotation: Paddle, Rotate API keys. https://developer.paddle.com/api-reference/about/rotate-api-keys (excerpt, 8 Dec 2026; used only for the dropped scenario)
- Portkey rotation: Portkey, Rotate credentials. https://portkey.ai/docs/support/rotate-credentials (excerpt, 8 Dec 2026; used only for the dropped scenario)
- Coinbase rotation: Coinbase Prime, API key rotation. https://docs.cdp.coinbase.com/prime/rest-api/api-key-rotation (excerpt, 8 Dec 2026; used only for the dropped scenario)
