// Routing plugin for Pi 1.8.0.
// Registers the virtual model "router/auto". Before every request Pi calls
// route(): the plugin reads signals from the conversation, asks an engine for
// advice, prices the switch, lets the policy decide, writes one decision record
// and returns the physical model to use.
//
// Use:   pi -e plugin/router.ts --model router/auto -p "..."
// Env:   ROUTER_POLICY  path to policy.yaml   (default: ../policy/policy.yaml next to this folder)
//        ROUTER_ENGINE  rules | score         (default: rules)
//        ROUTER_LOG     decision log path     (default: ~/.routed-harness/decisions.jsonl)
//        ROUTER_OFF=1   pin the baseline model (off-switch for non-interactive runs)
//        ROUTER_TAKEOVER=1  select router/auto at session start, whatever --model said
//                       (used under Harbor, which passes a physical --model)
// A file router.config.json next to this file can set the same values
// (keys: policy, engine, log, off, takeover); environment variables win.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy, modelForTier, tierOfModel, type Policy, type Tier } from "./src/policy.ts";
import { analyse } from "./src/signals.ts";
import { bridgeSignatures, foreignToolCallInChain } from "./src/signature.ts";
import { rulesEngine, safeAdvise, scoreEngine, type Engine } from "./src/engines.ts";
import { cacheState, estimateSwitch, prefixTokens, spentSoFar, type Prices } from "./src/pricing.ts";
import { decide } from "./src/decide.ts";
import { buildReceipt, logPath, receiptText, writeRecord, type Receipt } from "./src/records.ts";

const PLUGIN_VERSION = "0.1.2";
const VPROVIDER = "router";
const VID = "auto";

interface RouterState {
  blockedUntilCall: number;
  lastSwitch?: { from: string; to: string; atCall: number };
}

function here(): string {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return typeof __dirname === "string" ? __dirname : process.cwd();
  }
}

const keyOf = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;
const splitKey = (k: string) => {
  const i = k.indexOf("/");
  return { provider: k.slice(0, i), id: k.slice(i + 1) };
};

function readConfig(): Record<string, any> {
  const p = resolve(here(), "router.config.json");
  try {
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
  } catch (e: any) {
    console.error(`[router] ignoring unreadable ${p}: ${e?.message ?? e}`);
    return {};
  }
}

export default function (pi: any) {
  const cfg = readConfig();
  if (cfg.log && !process.env.ROUTER_LOG) process.env.ROUTER_LOG = String(cfg.log);
  const defaultPolicy = existsSync(resolve(here(), "policy.yaml")) ? resolve(here(), "policy.yaml") : resolve(here(), "..", "policy", "policy.yaml");
  const policyPath = process.env.ROUTER_POLICY ?? cfg.policy ?? defaultPolicy;
  const takeover = (process.env.ROUTER_TAKEOVER ?? (cfg.takeover ? "1" : "")) === "1";
  let policy: Policy | undefined;
  let policyError: string | undefined;
  try {
    policy = loadPolicy(policyPath);
  } catch (e: any) {
    policyError = String(e?.message ?? e);
    console.error(`[router] ${policyError}`);
  }

  const weightsPath = resolve(here(), "engines", "score-weights.json");
  const engines: Record<string, () => Engine> = { rules: () => rulesEngine, score: () => scoreEngine(weightsPath) };
  let engineName = process.env.ROUTER_ENGINE ?? cfg.engine ?? "rules";
  let engine: Engine;
  try {
    engine = (engines[engineName] ?? engines.rules)();
  } catch (e: any) {
    console.error(`[router] engine ${engineName} failed to load (${e?.message ?? e}); using rules`);
    engineName = "rules";
    engine = rulesEngine;
  }

  let routingOff = (process.env.ROUTER_OFF ?? (cfg.off ? "1" : "")) === "1";
  let compactedSinceLastCall = false;
  let decisionSeq = 0;
  let pending: Record<string, any> | undefined;
  const recent: Record<string, any>[] = [];
  let lastReceipt: Receipt | undefined;

  const flush = (outcome?: Record<string, unknown>) => {
    if (!pending) return;
    const rec = { ...pending, outcome: outcome ?? { note: "no response recorded" } };
    writeRecord(rec);
    recent.push(rec);
    if (recent.length > 50) recent.shift();
    pending = undefined;
  };

  const pricesOf = (ctx: any, key: string): Prices | undefined => {
    const { provider, id } = splitKey(key);
    const c = ctx.modelRegistry.find(provider, id)?.cost;
    return c ? { input: c.input, output: c.output, cacheRead: c.cacheRead, cacheWrite: c.cacheWrite } : undefined;
  };

  pi.registerVirtualModel({
    provider: VPROVIDER,
    id: VID,
    name: "Routed (policy)",
    async route(request: any, ctx: any) {
      const started = Date.now();
      const sticky = request.failed ?? request.previous;
      try {
        if (!policy) {
          if (sticky) return { model: sticky.model, thinkingLevel: sticky.thinkingLevel ?? "low" };
          throw new Error(`routing disabled, policy not loaded: ${policyError}`);
        }
        const p = policy;
        const find = (key: string) => {
          const { provider, id } = splitKey(key);
          return ctx.modelRegistry.find(provider, id);
        };
        const entryFor = (key: string) => p.allowed_models.find((m) => m.model === key);

        // Compaction summaries and other calls outside the agent loop: no decision, no state.
        if (request.reason === "direct") {
          const m = sticky?.model ?? find(p.baseline_model);
          return { model: m, thinkingLevel: sticky?.thinkingLevel ?? entryFor(p.baseline_model)?.thinking ?? "low" };
        }

        flush(); // a decision with no response before the next request (should not happen, but never lose one)
        const messages: readonly any[] = request.messages ?? [];
        const call = messages.filter((m) => m?.role === "assistant").length;
        const state: RouterState = request.state ?? { blockedUntilCall: 0 };

        if (routingOff) {
          const m = find(p.baseline_model);
          pending = { type: "decision", id: ++decisionSeq, t: new Date().toISOString(), call, reason: request.reason, rules: ["off_switch"], chosen: p.baseline_model, plugin: PLUGIN_VERSION, policy_version: p.version };
          return { model: m, thinkingLevel: entryFor(p.baseline_model)?.thinking ?? "low" };
        }

        const prevKey = request.reason === "retry" && request.failed ? keyOf(request.failed.model) : request.previous ? keyOf(request.previous.model) : undefined;
        const currentTier: Tier = (prevKey && tierOfModel(p, prevKey)) || p.start_tier;
        const { features } = analyse(messages, {
          window: p.step_up.window_turns,
          editLimit: p.same_file_edit_limit,
          enabled: p.signals,
          floorPrefixes: p.floors.map((f) => f.path_prefix),
        });
        const advice = safeAdvise(engine, {
          features,
          currentTier,
          stepUpSignalsNeeded: p.step_up.signals_needed,
          stepDownProgressNeeded: p.step_down.progress_turns_needed,
        });
        const curKey = prevKey ?? modelForTier(p, currentTier).model;
        const lifetime = find(curKey)?.promptCache?.short ?? p.cache_lifetime_seconds_default;
        const cache = cacheState(messages, Date.now(), lifetime, compactedSinceLastCall);
        const { prefix, out } = prefixTokens(messages);
        const spent = spentSoFar(messages);
        // A switch onto a Google model is unsafe mid-chain when a tool call in the chain was
        // written by another model: Pi drops those signatures and Gemini 3 rejects the request.
        // With the signature bridge on, the plugin supplies the missing signatures instead.
        const sigUnsafe = (key: string): boolean => {
          if (p.signature_bridge) return false;
          const m = find(key);
          const google = !!m && (m.provider === "google" || String(m.api).startsWith("google"));
          return google && foreignToolCallInChain(messages, m.provider, m.id);
        };

        let retry: any;
        if (request.reason === "retry") {
          const ls = state.lastSwitch;
          retry = {
            failedIsFirstAfterSwitch: !!(ls && prevKey === ls.to && ls.atCall === call),
            revertTier: ls ? tierOfModel(p, ls.from) : undefined,
            errorMessage: request.failed?.message?.errorMessage,
          };
        }

        const d = decide({
          policy: p,
          reason: request.reason,
          currentTier,
          advice,
          features,
          cache,
          spentUsd: spent,
          call,
          blockedUntilCall: state.blockedUntilCall,
          retry,
          startOfSubtask: false, // level 2 (sub-tasks) is not wired yet; see KNOWN_GAPS.md
          estimate: (to) => {
            const a = pricesOf(ctx, curKey);
            const b = pricesOf(ctx, modelForTier(p, to).model);
            return a && b ? estimateSwitch(prefix, out, a, b, cache.warm, p.no_switch.horizon_calls) : undefined;
          },
          signatureUnsafe: (to) => sigUnsafe(modelForTier(p, to).model),
        });

        const chosen = modelForTier(p, d.tier);
        let model = find(chosen.model);
        const rules = [...d.rules];
        if (!model) {
          rules.push(`model_not_found:${chosen.model}`);
          if (!sticky) throw new Error(`model ${chosen.model} not in Pi's catalog`);
          model = sticky.model;
        }
        const chosenKey = keyOf(model);
        const switched = chosenKey !== curKey;
        const newState: RouterState = {
          blockedUntilCall: d.blockedUntilCall,
          lastSwitch: switched ? { from: curKey, to: chosenKey, atCall: call } : state.lastSwitch,
        };
        const stateChanged = JSON.stringify(newState) !== JSON.stringify(state) || request.state === undefined;
        if (request.reason !== "retry" || !d.rules.includes("failed_switch_revert")) compactedSinceLastCall = false;

        pending = {
          type: "decision",
          id: ++decisionSeq,
          t: new Date().toISOString(),
          session: ctx.sessionManager?.getSessionId?.(),
          plugin: PLUGIN_VERSION,
          policy_version: p.version,
          call,
          reason: request.reason,
          engine: engine.name,
          engine_input: features,
          engine_output: advice,
          rules,
          current: { model: curKey, tier: currentTier },
          chosen: { model: chosenKey, tier: d.tier, thinking: chosen.thinking },
          switched,
          cache,
          estimate: d.estimate ?? null,
          // stay/switch estimates for every usable tier, so a policy change can be replayed over the trace
          estimates_by_tier: Object.fromEntries(
            (["cheap", "mid", "strong"] as Tier[])
              .filter((t) => p.tiers[t].length > 0)
              .map((t) => {
                const a = pricesOf(ctx, curKey);
                const b = pricesOf(ctx, modelForTier(p, t).model);
                return [t, a && b ? estimateSwitch(prefix, out, a, b, cache.warm, p.no_switch.horizon_calls) : null];
              }),
          ),
          floors_touched: features.floors_touched,
          signature_unsafe_by_tier: Object.fromEntries(
            (["cheap", "mid", "strong"] as Tier[]).filter((t) => p.tiers[t].length > 0).map((t) => [t, sigUnsafe(modelForTier(p, t).model)]),
          ),
          signature_bridge_on: !!p.signature_bridge,
          blocked_until_call: state.blockedUntilCall,
          stay_switch_prices: { current: pricesOf(ctx, curKey) ?? null, chosen: pricesOf(ctx, chosenKey) ?? null, source: "pi-catalog" },
          spent_usd_so_far: spent,
          retry: retry ?? null,
          route_ms: Date.now() - started,
        };
        return { model, thinkingLevel: chosen.thinking, ...(stateChanged ? { state: newState } : {}) };
      } catch (e: any) {
        // Never crash the session: fall back to the model that handled the turn.
        writeRecord({ type: "router_error", t: new Date().toISOString(), reason: request?.reason, error: String(e?.message ?? e) });
        if (sticky) return { model: sticky.model, thinkingLevel: sticky.thinkingLevel ?? "low" };
        throw e;
      }
    },
  });

  // Signature bridge (policy: signature_bridge). Runs on every outgoing request;
  // changes only Google payloads with a missing signature in the current turn.
  pi.on("before_provider_request", (e: any) => {
    if (!policy?.signature_bridge) return undefined;
    try {
      const { payload, added } = bridgeSignatures(e?.payload);
      if (!added) return undefined;
      if (pending) pending.signature_bridge_added = (pending.signature_bridge_added ?? 0) + added;
      else writeRecord({ type: "signature_bridge", t: new Date().toISOString(), added });
      return payload;
    } catch (err: any) {
      writeRecord({ type: "router_error", t: new Date().toISOString(), where: "signature_bridge", error: String(err?.message ?? err) });
      return undefined;
    }
  });

  // Attach the provider's reported usage to the decision it belongs to.
  pi.on("message_end", async (e: any) => {
    const m = e?.message;
    if (m?.role !== "assistant" || !pending) return;
    const u = m.usage ?? {};
    flush({
      answered_by: `${m.provider}/${m.model}`,
      stop_reason: m.stopReason,
      error: m.errorMessage ?? null,
      provider_error: m.stopReason === "error",
      usage: { input: u.input, cache_read: u.cacheRead, cache_write: u.cacheWrite, output: u.output, reasoning: u.reasoning ?? null },
      cost_usd: u.cost?.total ?? null,
      cost_is_provider_billed: !!u.cost?.totalFromProvider,
      duration_ms: m.durationMs ?? null,
    });
  });

  pi.on("session_compact", async () => {
    compactedSinceLastCall = true; // a compaction is treated as a cache reset
    writeRecord({ type: "compaction", t: new Date().toISOString() });
  });

  pi.on("agent_end", async (e: any, ctx: any) => {
    flush();
    if (!policy) return;
    try {
      // Pi's auto-retry starts a new agent run, so read the whole task from the
      // session branch (since the last user message), not only this run's messages.
      let msgs: any[] = e?.messages ?? [];
      try {
        const branch = ctx.sessionManager?.getBranch?.() ?? [];
        const all = branch.filter((x: any) => x?.type === "message").map((x: any) => x.message);
        let u = -1;
        for (let k = all.length - 1; k >= 0; k--) if (all[k]?.role === "user") { u = k; break; }
        if (all.length) msgs = all.slice(u);
      } catch { /* keep the run's messages */ }
      lastReceipt = buildReceipt(msgs, {
        session: ctx.sessionManager?.getSessionId?.(),
        policyVersion: policy.version,
        engine: engine.name,
        pinnedModel: policy.baseline_model,
        pinnedPrices: pricesOf(ctx, policy.baseline_model),
      });
      writeRecord(lastReceipt as any);
      if (ctx.hasUI) ctx.ui.notify(receiptText(lastReceipt), "info");
      else console.error(receiptText(lastReceipt));
    } catch (err: any) {
      writeRecord({ type: "router_error", t: new Date().toISOString(), where: "receipt", error: String(err?.message ?? err) });
    }
  });

  pi.on("session_shutdown", async () => flush());

  pi.on("session_start", async (_e: any, ctx: any) => {
    if (policyError && ctx.hasUI) ctx.ui.notify(`Router: policy not loaded, routing is off.\n${policyError}`, "error");
    if (takeover && policy && !routingOff) {
      const from = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null;
      const m = ctx.modelRegistry.find(VPROVIDER, VID);
      let ok = false;
      try {
        ok = m ? await pi.setModel(m) : false;
      } catch (e: any) {
        writeRecord({ type: "router_error", t: new Date().toISOString(), where: "takeover", error: String(e?.message ?? e) });
      }
      writeRecord({ type: "takeover", t: new Date().toISOString(), from, ok });
      if (!ok) console.error("[router] could not select router/auto at session start; running on the --model given");
    }
  });

  const say = (ctx: any, text: string) => (ctx.hasUI ? ctx.ui.notify(text, "info") : console.log(text));

  pi.registerCommand("route", {
    description: "Routing: explain recent decisions | off | on | engine <rules|score> | receipt | status",
    handler: async (args: string, ctx: any) => {
      const [cmd, arg] = (args ?? "").trim().split(/\s+/);
      if (!policy) return say(ctx, `Routing is off: policy not loaded.\n${policyError}`);
      switch (cmd || "explain") {
        case "explain": {
          const n = Number(arg) || 5;
          const lines = recent.slice(-n).map(explain);
          return say(ctx, lines.length ? lines.join("\n") : "No routing decisions yet in this session.");
        }
        case "off": {
          routingOff = true;
          const { provider, id } = splitKey(policy.baseline_model);
          const m = ctx.modelRegistry.find(provider, id);
          const ok = m ? await pi.setModel(m) : false;
          writeRecord({ type: "off_switch", t: new Date().toISOString(), pinned: policy.baseline_model, setModel_ok: ok });
          return say(ctx, `Routing off. Pi is pinned to ${policy.baseline_model}${ok ? "" : " (setModel failed; the router will still return this model)"}.`);
        }
        case "on": {
          routingOff = false;
          const m = ctx.modelRegistry.find(VPROVIDER, VID);
          const ok = m ? await pi.setModel(m) : false;
          writeRecord({ type: "on_switch", t: new Date().toISOString(), setModel_ok: ok });
          return say(ctx, ok ? "Routing on (router/auto selected)." : "Routing flag on, but router/auto could not be selected; use /model router/auto.");
        }
        case "engine": {
          if (!arg || !engines[arg]) return say(ctx, `Engines: ${Object.keys(engines).join(", ")}. Current: ${engine.name}.`);
          try {
            engine = engines[arg]();
            engineName = arg;
            return say(ctx, `Engine is now ${engine.name}. The policy is unchanged.`);
          } catch (e: any) {
            return say(ctx, `Engine ${arg} failed to load: ${e?.message ?? e}. Still using ${engine.name}.`);
          }
        }
        case "receipt":
          return say(ctx, lastReceipt ? receiptText(lastReceipt) : "No task has finished yet in this session.");
        case "status":
          return say(ctx, `Routing ${routingOff ? "OFF" : "on"} | policy ${policy.version} (${policyPath}) | engine ${engine.name} | log ${logPath()}`);
        default:
          return say(ctx, "Usage: /route [explain [n] | off | on | engine <rules|score> | receipt | status]");
      }
    },
  });
}

/** One decision in plain words, for /route. */
export function explain(r: any): string {
  if (r.rules?.includes("off_switch")) return `Call ${r.call}: routing off, used ${r.chosen}.`;
  const verb = r.switched ? `switched ${r.current.model} -> ${r.chosen.model}` : `stayed on ${r.chosen.model}`;
  const held = (r.rules ?? []).filter((x: string) => !x.startsWith("engine_advice")).join(", ") || "none";
  const est = r.estimate ? ` Est. saving over ${r.estimate.horizon_calls} calls: $${r.estimate.saving_over_horizon_usd.toFixed(5)}.` : "";
  const got = r.outcome?.answered_by ? ` Answered by ${r.outcome.answered_by}${r.outcome.provider_error ? " (provider error)" : ""}.` : "";
  return `Call ${r.call} (${r.reason}): ${verb} [${r.chosen.tier}]. Engine ${r.engine} advised ${r.engine_output.tier} (${r.engine_output.reason}). Rules: ${held}. Cache ${r.cache.warm ? "warm" : "cold"}.${est}${got}`;
}
