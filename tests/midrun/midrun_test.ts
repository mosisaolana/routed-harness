import { appendFileSync } from "node:fs";

const LOG = "/work/midrun.log";
const TO_PROVIDER = process.env.TO_PROVIDER ?? "google";
const TO_MODEL = process.env.TO_MODEL ?? "";

function log(o: Record<string, unknown>) {
  appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n");
}

export default function (pi: any) {
  let turn = 0;

  pi.on("turn_start", async (_e: any, ctx: any) => {
    turn++;
    log({ ev: "turn_start", turn, ctxModel: ctx.model?.id });
  });

  pi.on("before_provider_request", async (e: any, ctx: any) => {
    log({
      ev: "before_provider_request",
      turn,
      ctxModel: ctx.model?.id,
      eventKeys: Object.keys(e ?? {}),
      payloadModel: e?.payload?.model,
    });
  });

  pi.on("message_end", async (e: any) => {
    const m = e?.message;
    if (m?.role === "assistant") {
      log({ ev: "message_end", turn, answeredBy: m.model, provider: m.provider });
    }
  });

  pi.on("model_select", async (e: any) => {
    log({ ev: "model_select", turn, eventKeys: Object.keys(e ?? {}), model: e?.model?.id });
  });

  pi.on("turn_end", async (_e: any, ctx: any) => {
    if (turn !== 1) return;
    const target = ctx.modelRegistry.find(TO_PROVIDER, TO_MODEL);
    if (!target) {
      log({ ev: "setModel_skipped", reason: "model not found", TO_MODEL });
      return;
    }
    const ok = await pi.setModel(target);
    log({ ev: "setModel_called", turn, ok, to: TO_MODEL });
  });
}
