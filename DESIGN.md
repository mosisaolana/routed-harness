# Design

Status: not started. Two pages at most.

Must contain (rubric row 3):

- The engines and the one interface they share
- The levels of routing and what context each level receives
- The switch-cost model: prefix size, cache state, prices
- What each switch loses
- How compaction is handled (a compaction summary is a cache reset)
- The mid-run model-change finding and how it was tested

Known from Pi's documentation (not yet tested): a virtual model's `route(request, ctx)` runs before every request; returning the previous model on a continuation keeps the cache; state returned by `route()` is stored on the session branch. See `interim/TRP2_W1_Monday_Notes.md`, section 6.
