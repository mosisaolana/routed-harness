# Failures

## Seen so far

| Date | What happened | Evidence | Counts as a plugin failure? |
|---|---|---|---|
| 2026-12-07 | Harbor setup timed out after 360 s on first Pi run (npm install takes about 2m53s here) | `interim/TRP2_W1_Monday_Notes.md` section 4 | No. Environment setting, fixed with a setup timeout multiplier |
| 2026-12-07 | Run ended on Gemini 503 "high demand", Pi auto-retry gave up at attempt 3, reward 0.0 | `interim/TRP2_W1_Monday_Notes.md` section 5 | No. Provider outage, excluded from pass rates |
| 2026-12-07 | Second run on the same task ended the same way (28 "high demand" lines in `pi.txt`) | `interim/TRP2_W1_Monday_Notes.md` section 7, item 6b | No. Provider outage, excluded from pass rates |

Must also contain (rubric row 8): every plugin failure seen this week, and every incident from `PREDICTIONS.md` that happened in the runs, each matched to its prediction.
