# Memo

To: Copperline's VP of Engineering
From: Mosisa Olana
Re: Should we route our coding agent between a cheap and a strong model?

## Recommendation

**Do not turn routing on with today's pair of models (Gemini 3.5 Flash-Lite and DeepSeek v4-pro).** Keep the agent pinned to DeepSeek v4-pro. Keep the plugin installed with routing off: its receipts and floors cost nothing, and it is ready for a pair of models where routing can pay.

## What routing saves

Nothing we can rely on with this pair. On our 12 tuning tasks the router (D) cost **$0.27 per solved task against $0.29 pinned to DeepSeek** over both of the pinned model's runs ($0.22 on its first run alone): about the same, and within the run-to-run noise. On the five held-out tasks, run after the plugin was frozen, the router passed the three tasks the pinned model passed at least once, at $0.07–0.22 per trial against $0.21–0.63 pinned ($0.28 per solved task against $0.66), but it spent $0.39 failing a task the pinned model also fails; with eight graded trials that is not a saving we can count on. The price list promised a 4.4x gap; in practice DeepSeek served about 98% of its prompt from cache and Flash-Lite about 85%, which leaves an effective gap of 1.4x (RESULTS.md). The router also stepped up to the strong model early, mostly while the agent was reproducing the bug, and then stayed there. A one-rule fix undoes those early step ups in a replay (REPLAY.md), but it has not been tested on real tasks.

## What it costs in failed tasks

On the tuning tasks graded for both, the router solved exactly the tasks the strong model's first run solved (8 of 10 each; a second run of the strong model solved 2 fewer of those 10, which is how noisy single runs are). On the five held-out tasks it passed 6 of its 8 graded trials over two runs; both failures were on tasks the pinned model failed in every run (one of them cannot pass in our test environment at all). With so few tasks, a drop in pass rate smaller than about 44 points (tuning) or 63 points (held-out) would not be visible, so we can say no large loss was seen, not that there is none.

## What an engineer will see

- No change in how the agent is used. Each task writes a **receipt**: which models ran, cost, cache hit rate, switches, and what the task would have cost pinned to DeepSeek.
- `/route explain` shows, for any step, which model ran, why (the rules that fired), and the estimated cost of staying versus switching.
- Tasks touching `payments/` or `auth/` always run on the strong model, whatever the task text says (tested by injection, 5 of 5). Today the `auth/` check also matches `oauth/`, which sent one task to the strong model needlessly ($0.37); matching whole folder names fixes it.
- On Gemini's free tier, runs can stop on quota errors (500 requests a day per project). Use a paid Gemini key before any production use.

## How to turn it off

`/route off` in Pi, or `ROUTER_OFF=1` for unattended runs, pins the agent to the baseline model at the next call; `/route on` resumes. Uninstalling the plugin removes it entirely.

## When to revisit

Route again when the cheap and strong models differ by more than about 3x **after caching**, which a day of receipts shows (cost and cached tokens per model, as in RESULTS.md), or when the strong model's cache is much weaker than the cheap one's.
