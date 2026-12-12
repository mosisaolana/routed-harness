# Finding: does a model change during a run take effect at the next LLM call? (Requirement 9)

Date: Tuesday 8 Dec 2026, run by me inside the `pi-dev` container.
Tags: **[observed]** seen in my own logs, **[docs]** read in Pi's documentation, **[inferred]** my reading of an observation, not tested.

## Question

If a plugin changes the model in the middle of an agent run, does the next LLM call use the new model, or does the change arrive late?

## How I tested it

- Pi 1.8.0 in the container, Google provider, one key.
- Test extension: `midrun_test.ts` (in this folder). It listens to `turn_start`, `before_provider_request`, `message_end` and `model_select`, and logs each with a UTC timestamp.
- At the end of turn 1 it calls `pi.setModel(<other model>)`. [docs: `pi.setModel(model)` takes a model object from `ctx.modelRegistry.find(provider, id)`]
- Prompt used: read `/work/hello.txt` (contents: "The secret word is harbor.") and report the word. This forces a tool call, so there is a turn 2.
- The extension logs the model named in each outgoing request payload and the model that answered.
- Command shape: `TO_MODEL=<second model> pi -e /work/midrun_test.ts --model google/<first model> -p "Read the file /work/hello.txt and tell me the secret word."`

## What I saw

| Run | Turn 1 model | Switch after turn 1 | Turn 2 request payload | Outcome | Log |
|---|---|---|---|---|---|
| A | gemini-3.5-flash-lite | to gemini-3.5-flash | gemini-3.5-flash | Failed with HTTP 400 | `midrun_A_flashlite_to_flash.log` |
| B | gemini-3.5-flash | to gemini-3.5-flash-lite | gemini-3.5-flash-lite | Worked; answered "harbor"; turn 3 also on flash-lite | `midrun_B_flash_to_flashlite.log` |

- [observed] In both runs the turn 2 request payload names the new model. `setModel` returned `ok:true`, and `model_select` fired before `turn_start` of turn 2. So the change takes effect at the very next LLM call.
- [observed] In run A the call after the switch failed. Pi printed this error (Google's wording): "Function call is missing a thought_signature in functionCall parts ... function call `default_api:read`, position 2." Status 400, INVALID_ARGUMENT.
- [observed] The same switch in the other direction (run B) did not fail.
- [observed] In run B, turn 1 on gemini-3.5-flash took about 90 seconds from request to answer (07:45:37 to 07:47:08 UTC). Not investigated: it may be provider load.
- [observed] Event field names: `before_provider_request` carries `type` and `payload`; `model_select` carries `type`, `model`, `previousModel` and `source`.

## What I infer (not tested)

- [inferred] Run A failed because the tool call written by gemini-3.5-flash-lite has no thought signature that gemini-3.5-flash accepts. Run B worked because a call written by gemini-3.5-flash is accepted by gemini-3.5-flash-lite. I have not inspected the saved history for signatures.

## Limits

- One run per direction; one provider; one model pair; one tool call in the history.
- I do not know whether other Gemini pairs fail, whether it depends on thinking level, or whether it also happens with more turns.

## What it means for the plugin

- A switch can fail outright, not only cost more. The policy needs a rule: if the call after a switch returns an error, return to the previous model and log the failure.
- The cheap-to-expensive direction is the one that failed here, so the switch-pricing code should not assume a switch is safe because it is cheap.

## Next checks

1. Inspect the session history from run A for the tool call's thought signature.
2. Try one more Gemini pair, and a pair across providers once a second provider is set up.
