509 call decisions with an estimate before and provider-reported usage after

| Decision kind | n | Median reported / estimated cost | Middle half (IQR) | Median prefix error | Sum estimated | Sum reported |
|---|---|---|---|---|---|---|
| stay (same model, same effort) | 495 | 1.44x | 1.04x to 2.65x | +0% | $1.3683 | $1.7553 |
| effort change (same model) | 5 | 6.12x | 3.40x to 9.06x | +0% | $0.0093 | $0.0426 |
| model switch | 9 | 0.78x | 0.58x to 0.88x | -1% | $0.2448 | $0.1920 |

Every model switch (first call on the new model):

| Trace | Call | From -> to | Cache assumed | Prefix est / reported | Cached tokens reported | Est. cost | Reported cost |
|---|---|---|---|---|---|---|---|
| swe-rebench__aws__bedrock-agentcore-sdk- | 9 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 31900 / 28266 | 2304 | $0.04235 | $0.03517 |
| swe-rebench__line__line-bot-sdk-python-9 | 0 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 550 / 2339 | 2304 | $0.00073 | $0.00080 |
| swe-rebench__modelcontextprotocol__pytho | 13 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 16853 / 13202 | 2176 | $0.02254 | $0.01508 |
| swe-rebench__oemof__tespy-921.jsonl | 35 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 82385 / 66450 | 2176 | $0.10897 | $0.08520 |
| swe-rebench__olofk__fusesoc-776_interfac | 12 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 13895 / 13722 | 2176 | $0.01848 | $0.01706 |
| swe-rebench__researchobject__ro-crate-py | 6 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 3034 / 3423 | 2176 | $0.00413 | $0.00204 |
| swe-rebench__scipp__plopp-513.jsonl | 3 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 26947 / 23501 | 2048 | $0.03565 | $0.02875 |
| swe-rebench__sigstore__sigstore-python-1 | 6 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 2041 / 2604 | 1920 | $0.00281 | $0.00126 |
| swe-rebench__tox-dev__tox-3683.jsonl | 10 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 6827 / 6924 | 2176 | $0.00914 | $0.00662 |

When a switch pays (catalog prices from the traces, per 1M tokens; output per call = median reported, 112 tokens):

| Prefix tokens | Warm call on strong | Warm call on cheap | Saving per call (strong -> cheap) | One-off cost of the cold first call on cheap | Calls to pay back |
|---|---|---|---|---|---|
| 5,000 | $0.00066 | $0.00043 | $0.00023 | $0.00135 | 5.8 |
| 20,000 | $0.00132 | $0.00088 | $0.00044 | $0.00540 | 12.2 |
| 50,000 | $0.00264 | $0.00178 | $0.00086 | $0.01350 | 15.6 |
| 100,000 | $0.00484 | $0.00328 | $0.00156 | $0.02700 | 17.3 |

A step DOWN to the cheap model pays only if the task continues for more calls than the last column; a step UP is never a saving (it is made for the task's sake), and its price is the strong model's cold first call.
