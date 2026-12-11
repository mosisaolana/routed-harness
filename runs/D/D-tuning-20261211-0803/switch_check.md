600 call decisions with an estimate before and provider-reported usage after

| Decision kind | n | Median reported / estimated cost | Middle half (IQR) | Median prefix error | Sum estimated | Sum reported |
|---|---|---|---|---|---|---|
| stay (same model, same effort) | 582 | 1.48x | 0.98x to 2.30x | +0% | $1.6447 | $2.0101 |
| effort change (same model) | 9 | 6.11x | 5.11x to 8.36x | +0% | $0.0061 | $0.0437 |
| model switch | 9 | 0.70x | 0.42x to 0.82x | +6% | $0.2191 | $0.1765 |

Every model switch (first call on the new model):

| Trace | Call | From -> to | Cache assumed | Prefix est / reported | Cached tokens reported | Est. cost | Reported cost |
|---|---|---|---|---|---|---|---|
| swe-rebench__aws__bedrock-agentcore-sdk- | 10 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 32737 / 28777 | 2304 | $0.04406 | $0.03726 |
| swe-rebench__line__line-bot-sdk-python-9 | 0 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 550 / 2339 | 2304 | $0.00073 | $0.00051 |
| swe-rebench__modelcontextprotocol__pytho | 3 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 2241 / 2582 | 2176 | $0.00322 | $0.00099 |
| swe-rebench__oemof__tespy-921.jsonl | 37 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 52411 / 47286 | 2176 | $0.06929 | $0.06160 |
| swe-rebench__olofk__fusesoc-776_interfac | 7 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 7007 / 7415 | 2176 | $0.00946 | $0.00745 |
| swe-rebench__researchobject__ro-crate-py | 3 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 2164 / 2505 | 2176 | $0.00308 | $0.00078 |
| swe-rebench__scipp__plopp-513.jsonl | 39 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 60041 / 46601 | 2048 | $0.07951 | $0.06214 |
| swe-rebench__tox-dev__sphinx-autodoc-typ | 5 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 3685 / 3923 | 2176 | $0.00496 | $0.00268 |
| swe-rebench__tox-dev__tox-3683.jsonl | 5 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 3563 / 4190 | 2176 | $0.00485 | $0.00309 |

When a switch pays (catalog prices from the traces, per 1M tokens; output per call = median reported, 124 tokens):

| Prefix tokens | Warm call on strong | Warm call on cheap | Saving per call (strong -> cheap) | One-off cost of the cold first call on cheap | Calls to pay back |
|---|---|---|---|---|---|
| 5,000 | $0.00071 | $0.00046 | $0.00025 | $0.00135 | 5.4 |
| 20,000 | $0.00137 | $0.00091 | $0.00046 | $0.00540 | 11.7 |
| 50,000 | $0.00269 | $0.00181 | $0.00088 | $0.01350 | 15.3 |
| 100,000 | $0.00489 | $0.00331 | $0.00158 | $0.02700 | 17.1 |

A step DOWN to the cheap model pays only if the task continues for more calls than the last column; a step UP is never a saving (it is made for the task's sake), and its price is the strong model's cold first call.
