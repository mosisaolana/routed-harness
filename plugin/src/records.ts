// Decision records (one JSON line each) and the end-of-task receipt.
// Writing a record must never break a session, so every write is guarded.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { Prices } from "./pricing.ts";

// Default location is outside the task's repository on purpose: files written
// into the repo under test could end up in the agent's patch.
export function logPath(): string {
  return process.env.ROUTER_LOG ?? join(homedir(), ".routed-harness", "decisions.jsonl");
}

let warned = false;
export function writeRecord(rec: Record<string, unknown>): void {
  try {
    const p = logPath();
    mkdirSync(dirname(p), { recursive: true });
    appendFileSync(p, JSON.stringify(rec) + "\n");
  } catch (e: any) {
    if (!warned) {
      warned = true;
      console.error(`[router] could not write decision record: ${e?.message ?? e}`);
    }
  }
}

export interface Receipt {
  type: "receipt";
  t: string;
  session: string | undefined;
  policy_version: string;
  engine: string;
  calls: number;
  provider_errors: number;
  model_mix: Record<string, { calls: number; cost_usd: number; input: number; cache_read: number; output: number }>;
  cost_usd: number;
  cost_is_provider_billed: boolean;
  cache_hit_rate: number | null;
  pinned_model: string;
  pinned_cost_usd_estimate: number | null;
  pinned_estimate_note: string;
  switches: number;
}

export function buildReceipt(
  messages: readonly any[],
  meta: { session?: string; policyVersion: string; engine: string; pinnedModel: string; pinnedPrices?: Prices },
): Receipt {
  const mix: Receipt["model_mix"] = {};
  let cost = 0, inp = 0, cr = 0, calls = 0, errors = 0, pinned = 0, billed = true, switches = 0;
  let prevModel: string | undefined;
  for (const m of messages) {
    if (m?.role !== "assistant") continue;
    if (m.stopReason === "error") { errors++; continue; }
    if (m.stopReason === "aborted" || !m.usage) continue;
    const key = `${m.provider}/${m.model}`;
    if (prevModel && prevModel !== key) switches++;
    prevModel = key;
    const u = m.usage;
    const e = (mix[key] ??= { calls: 0, cost_usd: 0, input: 0, cache_read: 0, output: 0 });
    e.calls++; e.cost_usd += u.cost?.total ?? 0; e.input += u.input; e.cache_read += u.cacheRead; e.output += u.output;
    calls++; cost += u.cost?.total ?? 0; inp += u.input; cr += u.cacheRead;
    if (!u.cost?.totalFromProvider) billed = false;
    if (meta.pinnedPrices) {
      const b = meta.pinnedPrices;
      pinned += (u.input * b.input + u.cacheRead * b.cacheRead + u.cacheWrite * b.cacheWrite + u.output * b.output) / 1_000_000;
    }
  }
  return {
    type: "receipt",
    t: new Date().toISOString(),
    session: meta.session,
    policy_version: meta.policyVersion,
    engine: meta.engine,
    calls,
    provider_errors: errors,
    model_mix: mix,
    cost_usd: cost,
    cost_is_provider_billed: calls > 0 && billed,
    cache_hit_rate: inp + cr > 0 ? cr / (inp + cr) : null,
    pinned_model: meta.pinnedModel,
    pinned_cost_usd_estimate: meta.pinnedPrices ? pinned : null,
    pinned_estimate_note: "ESTIMATE: same token counts and cache hits re-priced at the pinned model's catalog prices; a pinned run would take a different path",
    switches,
  };
}

export function receiptText(r: Receipt): string {
  const lines = [
    `Routing receipt (policy ${r.policy_version}, engine ${r.engine})`,
    `  calls: ${r.calls}, switches: ${r.switches}, provider errors: ${r.provider_errors}`,
    ...Object.entries(r.model_mix).map(([k, v]) => `  ${k}: ${v.calls} calls, $${v.cost_usd.toFixed(4)}`),
    `  cost: $${r.cost_usd.toFixed(4)} (${r.cost_is_provider_billed ? "billed by provider" : "catalog estimate"})`,
    `  cache hit rate: ${r.cache_hit_rate === null ? "n/a" : (100 * r.cache_hit_rate).toFixed(1) + "%"}`,
    `  if pinned to ${r.pinned_model}: ${r.pinned_cost_usd_estimate === null ? "n/a" : "$" + r.pinned_cost_usd_estimate.toFixed(4)} (estimate)`,
  ];
  const x = r as any;
  if (x.switch_attempts) lines.splice(2, 0, `  switch attempts: ${x.switch_attempts.model} model, ${x.switch_attempts.effort} effort`);
  if (x.subtasks?.count) lines.push(`  sub-tasks: ${x.subtasks.count}, $${x.subtasks.cost_usd.toFixed(4)}; total with sub-tasks $${x.total_cost_usd.toFixed(4)}`);
  return lines.join("\n");
}
