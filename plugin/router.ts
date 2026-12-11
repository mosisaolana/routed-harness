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
import { loadPolicy, modelForTier, tierOf, type Policy, type Tier } from "./src/policy.ts";
import { analyse } from "./src/signals.ts";
import { bridgeSignatures, foreignToolCallInChain } from "./src/signature.ts";
import { rulesEngine, safeAdvise, scoreEngine, type Engine } from "./src/engines.ts";
import { cacheState, estimateSwitch, prefixTokens, spentSoFar, type Prices } from "./src/pricing.ts";
import { decide } from "./src/decide.ts";
import { buildReceipt, logPath, receiptText, writeRecord, type Receipt } from "./src/records.ts";
import { runSubtask, writeSpec } from "./src/subtask.ts";
import { Pacer, estimateTokens, payloadModel, type PaceResult } from "./src/pacer.ts";
import { Type } from "typebox";

const PLUGIN_VERSION = "0.3.0";
const VPROVIDER = "router";
const VID = "auto";

interface RouterState {
  blockedUntilCall: number;
  lastSwitch?: { from: string; to: string; fromThinking?: string; toThinking?: string; atCall: number };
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
  // Pacer (policy: pacing). Budget divided by the number of trials running at once.
  const paceShare = Math.max(1, Number(process.env.ROUTER_PACE_SHARE ?? cfg.pace_share ?? 1) || 1);
  const pacer = new Pacer(policy?.pacing?.limits ?? {}, paceShare);
  let lastPace: PaceResult | undefined;
  const switchAttempts = { model: 0, effort: 0 };
  // The entry this router chose last, by model. Pi may report a different effective effort
  // (for example "off" on a model without reasoning), so the tier is taken from the router's
  // own choice when the model matches, not inferred back from the reported effort.
  const lastChosen = new Map<string, string>();
  const subtasks = { count: 0, cost_usd: 0, by_model: {} as Record<string, { count: number; cost_usd: number }> };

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
        const baseline = p.allowed_models.find((m) => m.id === p.baseline_model || m.model === p.baseline_model)!;

        // Compaction summaries and other calls outside the agent loop: no decision, no state.
        if (request.reason === "direct") {
          const m = sticky?.model ?? find(baseline.model);
          return { model: m, thinkingLevel: sticky?.thinkingLevel ?? baseline.thinking };
        }

        flush(); // a decision with no response before the next request (should not happen, but never lose one)
        const messages: readonly any[] = request.messages ?? [];
        const call = messages.filter((m) => m?.role === "assistant").length;
        const state: RouterState = request.state ?? { blockedUntilCall: 0 };

        if (routingOff) {
          const m = find(baseline.model);
          pending = { type: "decision", level: "call", id: ++decisionSeq, t: new Date().toISOString(), call, reason: request.reason, rules: ["off_switch"], chosen: { model: baseline.model, tier: tierOf(p, baseline.model, baseline.thinking), thinking: baseline.thinking }, plugin: PLUGIN_VERSION, policy_version: p.version };
          return { model: m, thinkingLevel: baseline.thinking };
        }

        const prevSel = request.reason === "retry" && request.failed ? request.failed : request.previous;
        const prevKey = prevSel ? keyOf(prevSel.model) : undefined;
        const prevThinking: string | undefined = prevSel?.thinkingLevel;
        const ownEntry = prevKey ? lastChosen.get(prevKey) : undefined;
        const ownTier = ownEntry ? (["cheap", "mid", "strong"] as Tier[]).find((t) => p.tiers[t].includes(ownEntry)) : undefined;
        const currentTier: Tier = ownTier || (prevKey && tierOf(p, prevKey, prevThinking)) || p.start_tier;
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
        const curEntry = modelForTier(p, currentTier);
        const curKey = prevKey ?? curEntry.model;
        const curThinking = ownEntry ? curEntry.thinking : prevThinking ?? curEntry.thinking;
        const curEntryId = ownEntry ?? curEntry.id;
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
        const estimateTo = (t: Tier) => {
          const target = modelForTier(p, t).model;
          const a = pricesOf(ctx, curKey);
          const b = pricesOf(ctx, target);
          // same model, other effort: assumed to keep the cache (checked against reported usage)
          return a && b ? estimateSwitch(prefix, out, a, b, cache.warm, p.no_switch.horizon_calls, target === curKey) : undefined;
        };
        const latencyOf = (t: Tier): number | null => {
          const key = modelForTier(p, t).model;
          const xs = messages
            .filter((m) => m?.role === "assistant" && `${m.provider}/${m.model}` === key && m.stopReason !== "error" && m.durationMs)
            .map((m) => m.durationMs / 1000)
            .sort((x, y) => x - y);
          return xs.length ? xs[Math.floor((xs.length - 1) / 2)] : null;
        };

        let retry: any;
        if (request.reason === "retry") {
          const ls = state.lastSwitch;
          const msg = String(request.failed?.message?.errorMessage ?? "");
          retry = {
            failedIsFirstAfterSwitch: !!(ls && prevKey === ls.to && ls.atCall === call),
            revertTier: ls ? tierOf(p, ls.from, ls.fromThinking) : undefined,
            errorMessage: msg.slice(0, 300),
            // 4xx other than 429 points at the switch itself (for example a missing thought signature);
            // timeouts, 429 and 5xx are the provider being busy.
            errorKind: /\b(400|401|403|404|422)\b|INVALID_ARGUMENT|thought_signature/i.test(msg) && !/\b429\b/.test(msg) ? "rejected" : "transient",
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
          startOfSubtask: false, // a sub-task is routed by the subtask tool, at a fresh context
          estimate: estimateTo,
          signatureUnsafe: (to) => sigUnsafe(modelForTier(p, to).model),
          latencySeconds: latencyOf,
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
        const modelChanged = chosenKey !== curKey;
        const effortChanged = !modelChanged && chosen.id !== curEntryId && chosen.thinking !== curThinking;
        lastChosen.set(chosenKey, chosen.id);
        const changeKind = modelChanged ? "model" : effortChanged ? "effort" : "none";
        if (changeKind !== "none") switchAttempts[changeKind]++;
        const newState: RouterState = {
          blockedUntilCall: d.blockedUntilCall,
          lastSwitch: changeKind !== "none" ? { from: curKey, to: chosenKey, fromThinking: curThinking, toThinking: chosen.thinking, atCall: call } : state.lastSwitch,
        };
        const stateChanged = JSON.stringify(newState) !== JSON.stringify(state) || request.state === undefined;
        if (!d.rules.some((r) => r.startsWith("failed_switch_revert"))) compactedSinceLastCall = false;

        pending = {
          type: "decision",
          level: "call",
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
          current: { model: curKey, tier: currentTier, thinking: curThinking, reported_thinking: prevThinking ?? null },
          chosen: { model: chosenKey, tier: d.tier, thinking: chosen.thinking, entry: chosen.id },
          switched: changeKind !== "none",
          change_kind: changeKind,
          cache,
          estimate: d.estimate ?? null,
          // stay/switch estimates for every usable tier, so a policy change can be replayed over the trace
          estimates_by_tier: Object.fromEntries(
            (["cheap", "mid", "strong"] as Tier[]).filter((t) => p.tiers[t].length > 0).map((t) => [t, estimateTo(t) ?? null]),
          ),
          floors_touched: features.floors_touched,
          signature_unsafe_by_tier: Object.fromEntries(
            (["cheap", "mid", "strong"] as Tier[]).filter((t) => p.tiers[t].length > 0).map((t) => [t, sigUnsafe(modelForTier(p, t).model)]),
          ),
          latency_median_s_by_tier: Object.fromEntries(
            (["cheap", "mid", "strong"] as Tier[]).filter((t) => p.tiers[t].length > 0).map((t) => [t, latencyOf(t)]),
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

  // Level 2: sub-tasks. The agent can hand a self-contained piece of work to a fresh Pi
  // process. The child gets only the written spec; the policy picks its model and effort
  // at this cold-cache moment; one decision record per sub-task, with the child's usage.
  pi.registerTool({
    name: "subtask",
    label: "Sub-task",
    description: [
      "Hand one self-contained piece of work to a fresh worker that does not see this conversation,",
      "for example: reproduce a failure and report the traceback, find where a behaviour is implemented,",
      "or write a focused test. Write a complete spec: the task, the files to start from, and when it is done.",
      "The worker reports back what it found or changed. A routing policy picks the worker's model.",
    ].join(" "),
    parameters: Type.Object({
      task: Type.String({ description: "What the worker must do, with every fact it needs" }),
      files: Type.Optional(Type.Array(Type.String(), { description: "Files or directories to start from" })),
      done_when: Type.Optional(Type.String({ description: "How the worker knows it is finished" })),
      difficulty: Type.Optional(Type.Union([Type.Literal("routine"), Type.Literal("hard")], { description: "Your estimate; the policy may still choose otherwise" })),
    }),
    async execute(_id: string, params: any, signal: AbortSignal, _onUpdate: any, ctx: any) {
      const started = Date.now();
      if (!policy) return { content: [{ type: "text", text: "Sub-task not run: routing policy not loaded." }], isError: true };
      const p = policy;
      const spec = writeSpec({ task: String(params.task ?? ""), files: params.files, done_when: params.done_when });
      const pseudo = [{ role: "user", content: spec }];
      const { features } = analyse(pseudo, { window: p.step_up.window_turns, editLimit: p.same_file_edit_limit, enabled: p.signals, floorPrefixes: p.floors.map((f) => f.path_prefix) });
      const startTier = p.start_tier;
      const advice = params.difficulty === "hard"
        ? { tier: "strong" as Tier, confidence: 0.6, reason: "caller marked the sub-task hard" }
        : safeAdvise(engine, { features, currentTier: startTier, stepUpSignalsNeeded: p.step_up.signals_needed, stepDownProgressNeeded: p.step_down.progress_turns_needed });
      const parentSpent = spentSoFar(ctx.sessionManager?.getBranch?.()?.filter((x: any) => x?.type === "message").map((x: any) => x.message) ?? []) + subtasks.cost_usd;
      const cold = { warm: false, idle_seconds: null, lifetime_seconds: p.cache_lifetime_seconds_default, reason: "start_of_subtask" };
      const specTokens = Math.ceil(spec.length / 4);
      const estimateTo = (t: Tier) => {
        const b = pricesOf(ctx, modelForTier(p, t).model);
        return b ? estimateSwitch(specTokens, 0, b, b, false, 1) : undefined;
      };
      const d = decide({
        policy: p, reason: "user", currentTier: startTier, advice, features, cache: cold, spentUsd: parentSpent,
        call: 0, blockedUntilCall: 0, startOfSubtask: true, estimate: estimateTo, signatureUnsafe: () => false,
      });
      const chosen = modelForTier(p, d.tier);
      const rec: Record<string, any> = {
        type: "decision", level: "subtask", id: ++decisionSeq, t: new Date().toISOString(),
        session: ctx.sessionManager?.getSessionId?.(), plugin: PLUGIN_VERSION, policy_version: p.version,
        reason: "subtask", engine: engine.name, engine_input: features, engine_output: advice, rules: d.rules,
        chosen: { model: chosen.model, tier: d.tier, thinking: chosen.thinking, entry: chosen.id },
        context: { receives: "written spec only (no parent history)", spec_chars: spec.length, spec },
        cache: cold, estimate: estimateTo(d.tier) ?? null, spent_usd_so_far: parentSpent,
      };
      const r = await runSubtask(spec, { model: chosen.model, thinking: chosen.thinking, cwd: ctx.cwd ?? process.cwd(), timeoutSeconds: p.subtask.timeout_seconds, signal });
      subtasks.count++;
      subtasks.cost_usd += r.usage.cost;
      const bm = (subtasks.by_model[r.model ?? chosen.model] ??= { count: 0, cost_usd: 0 });
      bm.count++; bm.cost_usd += r.usage.cost;
      rec.outcome = {
        answered_by: r.model ?? null, ok: r.ok, turns: r.turns, stop_reason: r.stopReason ?? null, error: r.error ?? null,
        usage: { input: r.usage.input, cache_read: r.usage.cacheRead, cache_write: r.usage.cacheWrite, output: r.usage.output },
        cost_usd: r.usage.cost, duration_ms: r.durationMs, result_chars: r.text.length,
      };
      rec.route_ms = Date.now() - started - r.durationMs;
      writeRecord(rec);
      recent.push(rec);
      const head = `[sub-task on ${r.model ?? chosen.model} (${chosen.thinking}), ${r.turns} turns, $${r.usage.cost.toFixed(4)}${r.ok ? "" : `, FAILED: ${r.error}`}]`;
      const body = r.text.length > p.subtask.max_result_chars ? r.text.slice(0, p.subtask.max_result_chars) + "\n[report truncated]" : r.text;
      return { content: [{ type: "text", text: `${head}\n${body || "(no report)"}` }], details: { decision: rec.id }, isError: !r.ok };
    },
  });

  // Signature bridge (policy: signature_bridge). Runs on every outgoing request;
  // changes only Google payloads with a missing signature in the current turn.
  pi.on("before_provider_request", async (e: any) => {
    // 1. Pacing: wait if this request would take the model over its per-minute budget.
    try {
      const model = payloadModel(e?.payload);
      if (model && pacer.limitFor(model)) {
        lastPace = await pacer.wait(model, estimateTokens(e?.payload));
        if (lastPace.wait_ms > 0) writeRecord({ type: "pace", t: new Date().toISOString(), share: paceShare, ...lastPace });
      } else {
        lastPace = undefined;
      }
    } catch (err: any) {
      writeRecord({ type: "router_error", t: new Date().toISOString(), where: "pacer", error: String(err?.message ?? err) });
    }
    // 2. Signature bridge (off in the graded policy).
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
    if (m?.role !== "assistant") return;
    const u = m.usage ?? {};
    const pace = lastPace;
    lastPace = undefined;
    // One record per model call in every configuration (routing on or off), so latency can be
    // measured the same way everywhere, with pacing waits kept apart.
    writeRecord({
      type: "call", t: new Date().toISOString(), model: `${m.provider}/${m.model}`, stop_reason: m.stopReason,
      error: m.stopReason === "error" ? String(m.errorMessage ?? "").slice(0, 300) : null,
      duration_ms: m.durationMs ?? null, pace_wait_ms: pace?.wait_ms ?? 0, pace_reason: pace?.reason ?? null,
      est_tokens: pace?.est_tokens ?? null,
      usage: { input: u.input, cache_read: u.cacheRead, cache_write: u.cacheWrite, output: u.output },
      cost_usd: u.cost?.total ?? null,
    });
    if (!pending) return;
    flush({
      answered_by: `${m.provider}/${m.model}`,
      stop_reason: m.stopReason,
      error: m.errorMessage ?? null,
      provider_error: m.stopReason === "error",
      usage: { input: u.input, cache_read: u.cacheRead, cache_write: u.cacheWrite, output: u.output, reasoning: u.reasoning ?? null },
      cost_usd: u.cost?.total ?? null,
      cost_is_provider_billed: !!u.cost?.totalFromProvider,
      duration_ms: m.durationMs ?? null,
      pace_wait_ms: pace?.wait_ms ?? 0,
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
      (lastReceipt as any).switch_attempts = { ...switchAttempts };
      (lastReceipt as any).subtasks = { count: subtasks.count, cost_usd: subtasks.cost_usd, by_model: subtasks.by_model };
      (lastReceipt as any).total_cost_usd = lastReceipt.cost_usd + subtasks.cost_usd;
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
  if (r.rules?.includes("off_switch")) return `Call ${r.call}: routing off, used ${r.chosen?.model ?? r.chosen}.`;
  if (r.level === "subtask") {
    const o = r.outcome ?? {};
    return `Sub-task: sent a ${r.context?.spec_chars}-character spec (no history) to ${r.chosen.model} (${r.chosen.thinking}) [${r.chosen.tier}]. Engine ${r.engine} advised ${r.engine_output.tier} (${r.engine_output.reason}). Rules: ${r.rules.filter((x: string) => !x.startsWith("engine_advice")).join(", ") || "none"}. ${o.ok ? "Done" : "Failed"} in ${o.turns ?? "?"} turns, $${(o.cost_usd ?? 0).toFixed(4)}.`;
  }
  const what = r.change_kind === "model" ? `switched model ${r.current.model} -> ${r.chosen.model}`
    : r.change_kind === "effort" ? `kept ${r.chosen.model}, effort ${r.current.thinking} -> ${r.chosen.thinking}`
    : `stayed on ${r.chosen.model} (${r.chosen.thinking})`;
  const held = (r.rules ?? []).filter((x: string) => !x.startsWith("engine_advice")).join(", ") || "none";
  const est = r.estimate ? ` Next call: stay $${r.estimate.stay_next_call_usd.toFixed(5)} vs this choice $${r.estimate.switch_next_call_usd.toFixed(5)}; over ${r.estimate.horizon_calls} calls ${r.estimate.saving_over_horizon_usd >= 0 ? "saves" : "costs"} $${Math.abs(r.estimate.saving_over_horizon_usd).toFixed(5)} (estimate).` : "";
  const got = r.outcome?.answered_by ? ` Answered by ${r.outcome.answered_by}${r.outcome.provider_error ? " (provider error)" : ""}; cached ${r.outcome.usage?.cache_read ?? 0} of ${(r.outcome.usage?.cache_read ?? 0) + (r.outcome.usage?.input ?? 0)} input tokens.` : "";
  return `Call ${r.call} (${r.reason}): ${what} [${r.chosen.tier}]. Engine ${r.engine} advised ${r.engine_output.tier} (${r.engine_output.reason}). Rules: ${held}. Cache ${r.cache.warm ? "warm" : "cold"}.${est}${got}`;
}
