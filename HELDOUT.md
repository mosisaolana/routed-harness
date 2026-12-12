# Held-out tasks

Received Fri 11 Dec 2026 at 14:35 EAT (11:35 UTC), from the course tutor, as the held-out list for the Week 1 Final. The same five tasks for every participant. Committed as received, unedited.

Dataset: `swe-rebench/swe-rebench-leaderboard` on Harbor.

| # | Task | Harbor page |
|---|---|---|
| 1 | nesquena__hermes-webui-330_interface | https://hub.harborframework.com/tasks/swe-rebench/nesquena__hermes-webui-330_interface |
| 2 | pyinfra-dev__pyinfra-1679_interface | https://hub.harborframework.com/tasks/swe-rebench/pyinfra-dev__pyinfra-1679_interface |
| 3 | copier-org__copier-2646 | https://hub.harborframework.com/tasks/swe-rebench/copier-org__copier-2646 |
| 4 | olofk__fusesoc-776_interface | https://hub.harborframework.com/tasks/swe-rebench/olofk__fusesoc-776_interface |
| 5 | sigma67__ytmusicapi-909_interface | https://hub.harborframework.com/tasks/swe-rebench/sigma67__ytmusicapi-909_interface |

## Checks made on receipt

- All five names are in the Harbor leaderboard dataset's task list (`data/swe_rebench_tasks.json`).
- All five are in the dataset's `2026_03` window (created 12 Apr to 7 May 2026, from `data/swe_rebench_dates.json`), not the newest window the brief describes (15 May to 1 July 2026).
- **Overlap with the tuning set:** `olofk__fusesoc-776_interface` is also tuning task 7 in `tuning_tasks.txt` (committed before tuning). It was run in tuning by A and D, and D's v0.7 traces on it were read when the v0.8 change was studied. Results on this task are reported separately, and the held-out summary is also given over the four tasks that were never tuned on.
- The list is 5 tasks, not the 20 the brief describes. The smallest detectable pass-rate drop in RESULTS.md is computed for 5 tasks.

## Timing

The list arrived before this repository's frozen tag was pushed. The tag `final-frozen` points to the last commit made before 11:35 UTC (its commit time is earlier than the list's arrival), so the plugin and policy that run on these tasks were fixed before the draw. Nothing under `plugin/` or `policy/` changes after that commit. Held-out runs start after this file is committed. Job IDs end in the start time in UTC: the first held-out job, `O-heldout-20261211-1150`, started 11:50 UTC (14:50 EAT), 15 minutes after the list arrived.

Best configuration for the held-out runs: **D** (plugin, engine 1, rules). E had not been run on the tuning set when the list arrived, so the selection rule in RESULTS.md could only be applied to D. See KNOWN_GAPS.md.

## Oracle check in this environment (11 Dec, job O-heldout-20261211-1150)

Harbor's oracle agent (applies the reference fix, no model) passed 4 of 5. It **failed `sigma67__ytmusicapi-909_interface`**: 14 tests error with `KeyError: 'auth'` (they need YouTube Music credentials the task container does not have) and 3 fail on live YouTube Music responses (`logged_in: 0`, missing `contents`). The task's tests call the live service, so this task cannot pass here with any agent, and its result depends on the service on the day. It is still run for every configuration (it was drawn), and RESULTS.md reports the held-out set three ways: all 5 tasks; the 4 the oracle passes; and the 3 that are both oracle-passable and not in the tuning set.
