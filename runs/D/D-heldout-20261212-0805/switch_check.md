258 call decisions with an estimate before and provider-reported usage after

| Decision kind | n | Median reported / estimated cost | Middle half (IQR) | Median prefix error | Sum estimated | Sum reported |
|---|---|---|---|---|---|---|
| stay (same model, same effort) | 251 | 1.34x | 0.96x to 2.33x | +0% | $0.8048 | $1.0499 |
| effort change (same model) | 4 | 9.28x | 8.10x to 11.60x | +1% | $0.0062 | $0.0607 |
| model switch | 3 | 0.69x | 0.69x to 0.80x | -14% | $0.1843 | $0.1295 |

Every model switch (first call on the new model):

| Trace | Call | From -> to | Cache assumed | Prefix est / reported | Cached tokens reported | Est. cost | Reported cost |
|---|---|---|---|---|---|---|---|
| swe-rebench__nesquena__hermes-webui-330_ | 44 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 76868 / 55269 | 2432 | $0.10176 | $0.07022 |
| swe-rebench__olofk__fusesoc-776_interfac | 7 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 16711 / 15167 | 2176 | $0.02229 | $0.01777 |
| swe-rebench__sigma67__ytmusicapi-909_int | 14 | gemini-3.5-flash-lite -> deepseek-v4-pro | lost | 39125 / 33561 | 2432 | $0.06021 | $0.04146 |

When a switch pays (catalog prices from the traces, per 1M tokens; output per call = median reported, 130 tokens):

| Prefix tokens | Warm call on strong | Warm call on cheap | Saving per call (strong -> cheap) | One-off cost of the cold first call on cheap | Calls to pay back |
|---|---|---|---|---|---|
| 5,000 | $0.00073 | $0.00047 | $0.00026 | $0.00135 | 5.2 |
| 20,000 | $0.00139 | $0.00092 | $0.00047 | $0.00540 | 11.5 |
| 50,000 | $0.00271 | $0.00182 | $0.00089 | $0.01350 | 15.2 |
| 100,000 | $0.00491 | $0.00332 | $0.00159 | $0.02700 | 17.0 |

A step DOWN to the cheap model pays only if the task continues for more calls than the last column; a step UP is never a saving (it is made for the task's sake), and its price is the strong model's cold first call.
