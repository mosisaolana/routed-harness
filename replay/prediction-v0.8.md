# Prediction for policy v0.8, written before the replay and before any v0.8 run

Written Fri 11 Dec 2026, 14:05 EAT (11:05 UTC), after reading D's v0.7 tuning traces (D-tuning-20261211-0803) and before running the replay or any task under v0.8.

## What v0.7 did

Nine D tasks moved to strong. One (line-bot-sdk) was a floor (below). Of the eight moved by signals, six stepped up between calls 3 and 10, before the agent had edited any file (their first edits came at turns 11 to 59); two (oemof/tespy, scipp/plopp) stepped up at calls 37 and 39, after their first edit. Before the first edit the agent is reading code and running the failing tests to reproduce the bug: failing tests and failed commands there are expected, not a sign of struggle. One task (line-bot-sdk) ran on strong from call 0 because the task text contained "auth/" (floor triggered at call 0 from the task text; whether it was a real auth/ path or part of a longer word such as "oauth/" is to be checked in the task text).

## The change

1. Failure signals count only from the turn of the agent's first edit, or from turn 20 if there is no edit by then (so an agent stuck exploring can still step up).
2. Floors match a path prefix only at a path boundary ("auth/" no longer matches "oauth/").

## Prediction

- Replay over D's v0.7 traces: every decision that went up before the first edit (signals all from pre-edit turns, turn < 20) is predicted to stay at its current tier under v0.8. I expect the six pre-edit first step-ups to be undone in the replay and the two post-edit ones to stay, and, only if the match was inside a longer word, the line-bot-sdk floor decision at call 0 to change from strong to cheap.
- Next-call cost summed over the replayed decisions: lower under v0.8 than live.
- On a re-run of D under v0.8 (12 tuning tasks): cost per task lower than v0.7 D, by roughly 15 to 30% (exploration moves from DeepSeek to Flash-Lite). Pass rate: same within one task, with a real risk of one fewer pass, because Flash-Lite explores less well. I would count v0.8 as worse if it loses two or more passes against v0.7 D on the tasks graded in both.
