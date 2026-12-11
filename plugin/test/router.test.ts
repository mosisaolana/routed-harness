// Unit tests that need no model and no key. Run: cd plugin && npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy, checkPolicy, moveTier, snapUp, modelForTier, tierOf, snapDown } from "../src/policy.ts";
import { writeSpec } from "../src/subtask.ts";
import { Pacer, estimateTokens, payloadModel } from "../src/pacer.ts";
import { analyse } from "../src/signals.ts";
import { bridgeSignatures, foreignToolCallInChain, SKIP_SIGNATURE } from "../src/signature.ts";
import { rulesEngine, scoreEngine, safeAdvise } from "../src/engines.ts";
import { estimateSwitch, cacheState } from "../src/pricing.ts";
import { decide, type DecideInput } from "../src/decide.ts";
import { buildReceipt } from "../src/records.ts";

const here = dirname(fileURLToPath(import.meta.url));
const policy = loadPolicy(resolve(here, "..", "..", "policy", "policy.yaml"));
const opts = { window: 3, editLimit: 3, enabled: policy.signals, floorPrefixes: ["payments/", "auth/"] };

// --- helpers to build a fake conversation ---
let n = 0;
const user = (text: string) => ({ role: "user", content: text, timestamp: 0 });
const asst = (calls: any[], extra: any = {}) => ({
  role: "assistant", provider: "google", model: "gemini-3.5-flash-lite", stopReason: "toolUse", timestamp: Date.now() - 1000, durationMs: 500,
  usage: { input: 1000, cacheRead: 9000, cacheWrite: 0, output: 200, totalTokens: 10200, cost: { total: 0.001 } },
  content: calls.map((c) => ({ type: "toolCall", id: `c${++n}`, thoughtSignature: "sig", ...c })), ...extra,
});
const result = (callMsg: any, i: number, isError: boolean, text = "") => ({ role: "toolResult", toolCallId: callMsg.content[i].id, toolName: callMsg.content[i].name, content: [{ type: "text", text }], isError, timestamp: 0 });
function turn(calls: any[], outcomes: [boolean, string][]) {
  const a = asst(calls);
  return [a, ...outcomes.map(([err, txt], i) => result(a, i, err, txt))];
}

const baseInput = (over: Partial<DecideInput>): DecideInput => ({
  policy, reason: "continuation", currentTier: "cheap", advice: { tier: "cheap", confidence: 0.5, reason: "" },
  features: analyse([user("fix it")], opts).features, cache: { warm: true, idle_seconds: 1, lifetime_seconds: 300, reason: "within_lifetime" },
  spentUsd: 0, call: 3, blockedUntilCall: 0, startOfSubtask: false,
  estimate: (to) => estimateSwitch(20000, 200, { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 }, { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 }, true, 5),
  signatureUnsafe: () => false, ...over,
});

test("policy file passes its own checks and has two usable tiers", () => {
  assert.equal(policy.version, "0.7");
  assert.equal(snapUp(policy, "mid"), "mid");
  assert.equal(moveTier(policy, "cheap", 1), "mid");
  assert.equal(moveTier(policy, "strong", -1), "mid");
});

test("policy checks reject a provider-errors-as-signals setting and unknown models", () => {
  const bad = { ...policy, provider_errors_are_signals: true, tiers: { cheap: ["x/y"], mid: [], strong: [] } };
  const errs = checkPolicy(bad);
  assert.ok(errs.some((e) => e.includes("provider_errors_are_signals")));
  assert.ok(errs.some((e) => e.includes("x/y")));
});

test("signals: failed command, failing tests, repeated edits, repeated calls", () => {
  const msgs = [
    user("fix the bug"),
    ...turn([{ name: "bash", arguments: { command: "ls nope" } }], [[true, "No such file"]]),
    ...turn([{ name: "bash", arguments: { command: "python -m pytest -q" } }], [[true, "1 failed, 3 passed"]]),
    ...turn([{ name: "edit", arguments: { path: "a.py", old: "1" } }], [[false, "ok"]]),
    ...turn([{ name: "edit", arguments: { path: "a.py", old: "2" } }], [[false, "ok"]]),
    ...turn([{ name: "edit", arguments: { path: "a.py", old: "3" } }], [[false, "ok"]]),
    ...turn([{ name: "edit", arguments: { path: "a.py", old: "3" } }], [[false, "ok"]]),
  ];
  const { features, turns } = analyse(msgs, opts);
  assert.equal(turns[0].failed_command, true);
  assert.equal(turns[1].failing_tests, true);
  assert.equal(turns[4].same_file_edited_repeatedly, true);
  assert.equal(turns[5].no_progress_turn, true);
  assert.equal(features.turns, 6);
  assert.ok(features.signals_in_window >= 2);
  assert.equal(features.progress_streak, 0);
});

test("signals: progress streak counts clean edits and passing tests", () => {
  const msgs = [
    user("go"),
    ...turn([{ name: "edit", arguments: { path: "a.py", x: 1 } }], [[false, "ok"]]),
    ...turn([{ name: "edit", arguments: { path: "b.py", x: 1 } }], [[false, "ok"]]),
    ...turn([{ name: "bash", arguments: { command: "pytest" } }], [[false, "5 passed"]]),
  ];
  assert.equal(analyse(msgs, opts).features.progress_streak, 3);
});

test("floors are found in tool arguments and in the task text", () => {
  const a = analyse([user("update payments/charge.py"), ...turn([{ name: "read", arguments: { path: "auth/login.py" } }], [[false, ""]])], opts);
  assert.deepEqual(a.features.floors_touched.sort(), ["auth/", "payments/"]);
});

test("decide: two signals in the window step up one tier, cheap to mid", () => {
  const msgs = [user("x"), ...turn([{ name: "bash", arguments: { command: "make" } }], [[true, "err"]]), ...turn([{ name: "bash", arguments: { command: "pytest" } }], [[true, "1 failed"]])];
  const features = analyse(msgs, opts).features;
  const d = decide(baseInput({ features, advice: safeAdvise(rulesEngine, { features, currentTier: "cheap", stepUpSignalsNeeded: 2, stepDownProgressNeeded: 3 }) }));
  assert.equal(d.tier, "mid");
  assert.ok(d.rules.includes("step_up"));
});

test("decide: a floor wins over the engine, applied last", () => {
  const features = analyse([user("edit payments/x.py")], opts).features;
  const d = decide(baseInput({ features, advice: { tier: "cheap", confidence: 1, reason: "task text says this is trivial" } }));
  assert.equal(d.tier, "strong");
  assert.equal(d.rules.at(-1), "floor:payments/");
});

test("decide: a step down is not allowed without a progress streak", () => {
  const d = decide(baseInput({ currentTier: "strong", advice: { tier: "cheap", confidence: 0.9, reason: "" } }));
  assert.equal(d.tier, "strong");
  assert.ok(d.rules.includes("step_down_not_earned"));
});

test("decide: an earned step down still has to pass the no-switch saving test", () => {
  const features = { ...analyse([user("x")], opts).features, progress_streak: 3 };
  const down = decide(baseInput({ currentTier: "strong", features, advice: { tier: "cheap", confidence: 0.9, reason: "" } }));
  assert.equal(down.tier, "mid"); // one tier down; strong->cheaper model saves more than the lost cache
  const noSaving = decide(baseInput({ currentTier: "strong", features, advice: { tier: "cheap", confidence: 0.9, reason: "" },
    estimate: () => estimateSwitch(20000, 0, { input: 1, output: 1, cacheRead: 0.1, cacheWrite: 0 }, { input: 0.9, output: 1, cacheRead: 0.09, cacheWrite: 0 }, true, 5) }));
  assert.equal(noSaving.tier, "strong");
  assert.ok(noSaving.rules.includes("no_switch:saving_below_switch_cost"));
});

test("decide: a cold cache is a cheap moment and skips the saving test", () => {
  const features = { ...analyse([user("x")], opts).features, progress_streak: 3 };
  const d = decide(baseInput({ currentTier: "strong", features, advice: { tier: "cheap", confidence: 0.9, reason: "" },
    cache: { warm: false, idle_seconds: 900, lifetime_seconds: 300, reason: "cache_cold_after_idle" }, estimate: () => undefined }));
  assert.equal(d.tier, "mid");
  assert.ok(d.rules.includes("cheap_moment:cache_cold_after_idle"));
});

test("decide: the signature guard holds a mid-chain switch when the target would reject it", () => {
  const features = { ...analyse([user("x")], opts).features, signals_in_window: 2 };
  const d = decide(baseInput({ features, signatureUnsafe: () => true }));
  assert.equal(d.tier, "cheap");
  assert.ok(d.rules.includes("signature_guard"));
});

test("decide: retry after a failed switch reverts and blocks switching for 3 calls", () => {
  const d = decide(baseInput({ reason: "retry", currentTier: "strong", retry: { failedIsFirstAfterSwitch: true, revertTier: "cheap" } }));
  assert.equal(d.tier, "cheap");
  assert.equal(d.blockedUntilCall, 3 + 3);
  const later = decide(baseInput({ call: 4, blockedUntilCall: 6, features: { ...analyse([user("x")], opts).features, signals_in_window: 3 } }));
  assert.equal(later.tier, "cheap");
  assert.ok(later.rules.includes("failed_switch_block"));
});

test("decide: a provider error on retry is not difficulty, stays on the failed model", () => {
  const d = decide(baseInput({ reason: "retry", retry: { failedIsFirstAfterSwitch: false, errorMessage: "503 high demand" } }));
  assert.equal(d.tier, "cheap");
  assert.deepEqual(d.rules, ["retry_stay_on_failed_model"]);
});

test("decide: cost ceiling blocks a step up", () => {
  const p = { ...policy, cost_ceiling_per_task_usd: 0.5 };
  const features = { ...analyse([user("x")], opts).features, signals_in_window: 3 };
  const d = decide(baseInput({ policy: p, features, spentUsd: 0.6 }));
  assert.equal(d.tier, "cheap");
  assert.ok(d.rules.includes("cost_ceiling"));
});

test("engines share one interface; a crashing engine keeps the current tier", () => {
  const f = analyse([user("x")], opts).features;
  const input = { features: f, currentTier: "cheap" as const, stepUpSignalsNeeded: 2, stepDownProgressNeeded: 3 };
  const score = scoreEngine(resolve(here, "..", "engines", "score-weights.json"));
  for (const e of [rulesEngine, score]) assert.ok(["cheap", "mid", "strong"].includes(e.advise(input).tier));
  const broken = { name: "broken", advise: () => { throw new Error("boom"); } };
  const a = safeAdvise(broken, input);
  assert.equal(a.tier, "cheap");
  assert.equal(a.confidence, 0);
});

test("pricing: switching loses the cache on the first call", () => {
  const e = estimateSwitch(100000, 0, { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 }, { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 }, true, 5);
  assert.ok(Math.abs(e.stay_next_call_usd - 0.003) < 1e-9);
  assert.ok(Math.abs(e.switch_next_call_usd - 0.15) < 1e-9); // 50x the stay call
  assert.ok(e.saving_over_horizon_usd < 0);
});

test("cache state: compaction and idle gaps make the cache cold", () => {
  const msgs = [user("x"), asst([])];
  assert.equal(cacheState(msgs, Date.now(), 300, true).reason, "after_compaction");
  assert.equal(cacheState(msgs, Date.now() + 10 * 60_000, 300, false).reason, "cache_cold_after_idle");
  assert.equal(cacheState(msgs, Date.now(), 300, false).warm, true);
});

test("foreign tool calls: calls written by another model make a Google switch unsafe (10 Dec smoke run)", () => {
  // the smoke run: 7 tool calls by flash-lite, then a step up to flash
  const chain = [user("fix"), asst([{ name: "bash", arguments: { command: "ls" } }]), asst([{ name: "bash", arguments: { command: "pytest" } }])];
  assert.equal(foreignToolCallInChain(chain, "google", "gemini-3.5-flash"), true);
  assert.equal(foreignToolCallInChain(chain, "google", "gemini-3.5-flash-lite"), false);
  assert.equal(foreignToolCallInChain([user("new task")], "google", "gemini-3.5-flash"), false);
});

test("bridge: adds the documented skip value to the first function call of each step in the current turn only", () => {
  const payload = {
    model: "gemini-3.5-flash",
    contents: [
      { role: "user", parts: [{ text: "old task" }] },
      { role: "model", parts: [{ functionCall: { name: "read", args: {} } }] }, // previous turn: not validated, left alone
      { role: "user", parts: [{ functionResponse: { name: "read", response: {} } }] },
      { role: "user", parts: [{ text: "fix the bug" }] }, // current turn starts here
      { role: "model", parts: [{ text: "plan" }, { functionCall: { name: "bash", args: { command: "ls" } } }, { functionCall: { name: "read", args: {} } }] },
      { role: "user", parts: [{ functionResponse: { name: "bash", response: {} } }] },
      { role: "model", parts: [{ functionCall: { name: "bash", args: {} }, thoughtSignature: "real-sig" }] },
    ],
    config: { tools: [] },
  };
  const { payload: out, added } = bridgeSignatures(payload);
  assert.equal(added, 1);
  assert.equal(out.contents[4].parts[1].thoughtSignature, SKIP_SIGNATURE); // first call of the step
  assert.equal(out.contents[4].parts[2].thoughtSignature, undefined); // parallel calls after the first: none needed
  assert.equal(out.contents[6].parts[0].thoughtSignature, "real-sig"); // real signature kept
  assert.equal(out.contents[1].parts[0].thoughtSignature, undefined); // previous turn untouched
  assert.equal(payload.contents[4].parts[1].thoughtSignature, undefined); // input not mutated
  assert.deepEqual(bridgeSignatures({ messages: [] }), { payload: { messages: [] }, added: 0 }); // non-Google payload unchanged
});

test("decide: with the bridge off, the guard holds a mid-chain step up; with it on, the step up goes ahead", () => {
  const features = { ...analyse([user("x")], opts).features, signals_in_window: 2 };
  assert.ok(decide(baseInput({ features, signatureUnsafe: () => true })).rules.includes("signature_guard"));
  const on = decide(baseInput({ features, policy: { ...policy, signature_bridge: true }, signatureUnsafe: () => false }));
  assert.equal(on.tier, "mid");
});

test("receipt: model mix, cache hit rate and pinned estimate", () => {
  const a = asst([]);
  const b = { ...asst([]), model: "gemini-3.5-flash" };
  const r = buildReceipt([user("x"), a, b, { ...asst([]), stopReason: "error" }], { policyVersion: "0.2", engine: "rules", pinnedModel: "google/gemini-3.5-flash", pinnedPrices: { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 } });
  assert.equal(r.calls, 2);
  assert.equal(r.switches, 1);
  assert.equal(r.provider_errors, 1);
  assert.ok(Math.abs((r.cache_hit_rate ?? 0) - 0.9) < 1e-9);
  assert.ok((r.pinned_cost_usd_estimate ?? 0) > 0);
});

test("decide: rules-engine advice of 'mid' from strong steps down to mid", () => {
  const features = { ...analyse([user("x")], opts).features, progress_streak: 3 };
  const advice = rulesEngine.advise({ features, currentTier: "strong", stepUpSignalsNeeded: 2, stepDownProgressNeeded: 3 });
  assert.equal(advice.tier, "mid");
  const d = decide(baseInput({ currentTier: "strong", features, advice }));
  assert.equal(d.tier, "mid");
  assert.ok(d.rules.includes("step_down"));
});

test("policy v0.5: the mid tier is the cheap model at higher effort; tiers resolve by model and effort", () => {
  assert.equal(modelForTier(policy, "cheap").model, modelForTier(policy, "mid").model);
  assert.notEqual(modelForTier(policy, "cheap").thinking, modelForTier(policy, "mid").thinking);
  assert.equal(tierOf(policy, "google/gemini-3.5-flash-lite", "high"), "mid");
  assert.equal(tierOf(policy, "google/gemini-3.5-flash-lite", "low"), "cheap");
  assert.equal(tierOf(policy, "deepseek/deepseek-v4-pro", "high"), "strong");
  assert.equal(tierOf(policy, "google/gemini-3.5-flash-lite", "minimal"), "cheap"); // unknown effort: lowest tier with that model
  assert.equal(snapDown(policy, "mid"), "mid");
});

test("policy checks: duplicate ids and a tier naming an unknown id are rejected", () => {
  const dup = { ...policy, allowed_models: [...policy.allowed_models, policy.allowed_models[0]] };
  assert.ok(checkPolicy(dup).some((e) => e.includes("unique id")));
  const bad = { ...policy, tiers: { ...policy.tiers, mid: ["nope"] } };
  assert.ok(checkPolicy(bad).some((e) => e.includes("nope")));
});

test("pricing: an effort change on the same model is priced as keeping the cache", () => {
  const lite = { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 };
  const keep = estimateSwitch(50000, 100, lite, lite, true, 5, true);
  assert.equal(keep.switch_cost_usd, 0);
  assert.ok(Math.abs(keep.switch_next_call_usd - keep.stay_next_call_usd) < 1e-12);
  assert.equal(keep.keeps_cache_assumed, true);
  const lose = estimateSwitch(50000, 100, lite, lite, true, 5, false);
  assert.ok(lose.switch_cost_usd > 0);
});

test("decide: the latency target holds a step up onto a model that has been slow in this session", () => {
  const p = { ...policy, latency_target_seconds: 60 };
  const features = { ...analyse([user("x")], opts).features, signals_in_window: 3 };
  const slow = decide(baseInput({ policy: p, features, latencySeconds: (t) => (t === "mid" ? 95 : 10) }));
  assert.equal(slow.tier, "cheap");
  assert.ok(slow.rules.some((r) => r.startsWith("latency_target:")));
  const unseen = decide(baseInput({ policy: p, features, latencySeconds: () => null }));
  assert.equal(unseen.tier, "mid");
});

test("decide: a failed switch records whether the provider rejected it or was busy", () => {
  const d = decide(baseInput({ reason: "retry", currentTier: "strong", retry: { failedIsFirstAfterSwitch: true, revertTier: "cheap", errorKind: "transient" } }));
  assert.equal(d.rules[0], "failed_switch_revert:transient");
});

test("sub-task spec: the child gets the task, files and report instructions, and nothing else", () => {
  const spec = writeSpec({ task: "Reproduce the failing test in tests/test_api.py", files: ["jwt/api_jwt.py"], done_when: "traceback captured" });
  assert.ok(spec.includes("do not see the parent's conversation"));
  assert.ok(spec.includes("jwt/api_jwt.py"));
  assert.ok(spec.includes("traceback captured"));
  assert.ok(spec.includes("## Report back"));
});

test("decide: a sub-task starts at a cold cache, so a step up is a cheap moment and floors still apply", () => {
  const features = analyse([user(writeSpec({ task: "fix rounding in payments/fees.py" }))], opts).features;
  const d = decide(baseInput({ reason: "user", features, startOfSubtask: true, cache: { warm: false, idle_seconds: null, lifetime_seconds: 300, reason: "start_of_subtask" } }));
  assert.equal(d.tier, "strong");
  assert.equal(d.rules.at(-1), "floor:payments/");
});

test("decide: an earned step down that only lowers effort (keeps the cache) is not held by the no-switch rule", () => {
  const lite = { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 };
  const features = { ...analyse([user("x")], opts).features, progress_streak: 3 };
  const d = decide(baseInput({ currentTier: "mid", features, advice: { tier: "cheap", confidence: 0.6, reason: "" },
    estimate: () => estimateSwitch(40000, 100, lite, lite, true, 5, true) }));
  assert.equal(d.tier, "cheap");
  assert.ok(!d.rules.some((r) => r.startsWith("no_switch")));
});

function fakeClock() {
  let now = 0;
  return { now: () => now, sleep: async (ms: number) => { now += ms; }, advance: (ms: number) => { now += ms; } };
}

test("pacer: waits when the next request would go over the per-minute token budget", async () => {
  const c = fakeClock();
  const p = new Pacer({ m: { tokens_per_minute: 100 } }, 1, c.now, c.sleep);
  assert.equal((await p.wait("m", 60)).wait_ms, 0);
  c.advance(10_000);
  const r = await p.wait("m", 60); // 60 + 60 > 100: wait until the first entry leaves the window
  assert.ok(r.wait_ms >= 50_000 && r.wait_ms <= 50_100);
  assert.equal(r.reason, "tokens_per_minute");
});

test("pacer: request limit, and the budget is divided among processes sharing it", async () => {
  const c = fakeClock();
  const p = new Pacer({ m: { requests_per_minute: 4 } }, 2, c.now, c.sleep); // 2 per process
  assert.deepEqual(p.budget("m"), { tpm: undefined, rpm: 2 });
  await p.wait("m", 1); await p.wait("m", 1);
  const r = await p.wait("m", 1);
  assert.equal(r.reason, "requests_per_minute");
  assert.ok(r.wait_ms >= 60_000);
});

test("pacer: unknown models pass straight through; a single oversized request is not blocked forever", async () => {
  const c = fakeClock();
  const p = new Pacer({ m: { tokens_per_minute: 100 } }, 1, c.now, c.sleep);
  assert.equal((await p.wait("other", 10_000)).wait_ms, 0);
  assert.equal((await p.wait("m", 500)).wait_ms, 0); // empty window: send it
  assert.equal(payloadModel({ model: "models/gemini-3.5-flash-lite" }), "gemini-3.5-flash-lite");
  assert.ok(estimateTokens({ contents: "x".repeat(400) }) >= 100);
});

test("policy v0.6 has pacing limits for the Gemini models", () => {
  assert.ok(policy.pacing?.limits["gemini-3.5-flash-lite"]?.tokens_per_minute);
});
