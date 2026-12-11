// Loads and checks policy/policy.yaml. Pure functions, no Pi imports.
import { readFileSync } from "node:fs";
import { parse } from "yaml";

export const TIER_ORDER = ["cheap", "mid", "strong"] as const;
export type Tier = (typeof TIER_ORDER)[number];

export interface ModelEntry {
  id: string; // name used in tiers; defaults to the model ("provider/id") when not given
  model: string; // "provider/id"
  thinking: string; // reasoning effort sent with this entry
}

export interface Policy {
  version: string;
  tiers: Record<Tier, string[]>;
  allowed_models: ModelEntry[];
  baseline_model: string;
  start_tier: Tier;
  cost_ceiling_per_task_usd: number | null;
  latency_target_seconds: number | null;
  subtask: { timeout_seconds: number; max_result_chars: number };
  pacing?: { limits: Record<string, { tokens_per_minute?: number; requests_per_minute?: number }> };
  floors: { path_prefix: string; minimum_tier: Tier }[];
  signals: string[];
  provider_errors_are_signals: boolean;
  same_file_edit_limit: number;
  step_up: { window_turns: number; signals_needed: number; tiers_up: number };
  step_down: { progress_turns_needed: number; tiers_down: number };
  no_switch: { horizon_calls: number; rule: string; applies_to: string; cheap_moments: string[] };
  cache_lifetime_seconds_default: number;
  after_failed_switch: { revert_to_previous_model: boolean; block_switching_turns: number };
  signature_guard: boolean;
  signature_bridge: boolean;
  off_switch: { command: string; env_var: string };
}

export function tierIndex(t: Tier): number {
  return TIER_ORDER.indexOf(t);
}

export function isTier(x: unknown): x is Tier {
  return typeof x === "string" && (TIER_ORDER as readonly string[]).includes(x);
}

/** Returns the list of problems; an empty list means the policy can run. */
export function checkPolicy(p: any): string[] {
  const errs: string[] = [];
  const need = (cond: boolean, msg: string) => {
    if (!cond) errs.push(msg);
  };
  need(typeof p === "object" && p !== null, "policy is not a mapping");
  if (errs.length) return errs;
  need(typeof p.version === "string", "version must be a quoted string");
  need(typeof p.tiers === "object" && p.tiers !== null, "tiers missing");
  need(Array.isArray(p.allowed_models) && p.allowed_models.length > 0, "allowed_models is empty");
  const ids = (p.allowed_models ?? []).map((m: any) => m?.id ?? m?.model);
  need(new Set(ids).size === ids.length, "allowed_models: every entry needs a unique id (or a unique model when no id is given)");
  for (const m of p.allowed_models ?? []) {
    need(typeof m?.model === "string" && m.model.includes("/"), `allowed_models: model must be "provider/id" (${JSON.stringify(m?.model)})`);
    need(typeof m?.thinking === "string", `allowed_models ${m?.id ?? m?.model}: thinking missing`);
  }
  const allowed = new Set<string>(ids);
  for (const t of TIER_ORDER) {
    const list = p.tiers?.[t];
    need(Array.isArray(list), `tiers.${t} must be a list (can be empty)`);
    for (const m of list ?? []) need(allowed.has(m), `tiers.${t}: ${m} is not in allowed_models`);
  }
  const nonEmpty = TIER_ORDER.filter((t) => (p.tiers?.[t] ?? []).length > 0);
  need(nonEmpty.length > 0, "every tier is empty");
  need(allowed.has(p.baseline_model) || (p.allowed_models ?? []).some((m: any) => m?.model === p.baseline_model), "baseline_model is not in allowed_models");
  need(p.latency_target_seconds === null || (typeof p.latency_target_seconds === "number" && p.latency_target_seconds > 0), "latency_target_seconds must be a positive number or null");
  need(Number.isInteger(p.subtask?.timeout_seconds) && p.subtask.timeout_seconds > 0, "subtask.timeout_seconds must be a positive integer");
  if (p.pacing !== undefined) {
    need(typeof p.pacing?.limits === "object" && p.pacing.limits !== null, "pacing.limits must be a mapping of model id to limits");
    for (const [m, l] of Object.entries<any>(p.pacing?.limits ?? {})) {
      for (const k of ["tokens_per_minute", "requests_per_minute"]) {
        if (l?.[k] !== undefined) need(Number.isInteger(l[k]) && l[k] > 0, `pacing.limits.${m}.${k} must be a positive integer`);
      }
    }
  }
  need(Number.isInteger(p.subtask?.max_result_chars) && p.subtask.max_result_chars > 0, "subtask.max_result_chars must be a positive integer");
  need(isTier(p.start_tier), "start_tier must be cheap, mid or strong");
  for (const f of p.floors ?? []) {
    need(typeof f?.path_prefix === "string", "floor without path_prefix");
    need(isTier(f?.minimum_tier), `floor ${f?.path_prefix}: minimum_tier invalid`);
  }
  need(p.provider_errors_are_signals === false, "provider_errors_are_signals must be false (POLICY.md rule 9)");
  for (const k of ["window_turns", "signals_needed", "tiers_up"])
    need(Number.isInteger(p.step_up?.[k]) && p.step_up[k] > 0, `step_up.${k} must be a positive integer`);
  for (const k of ["progress_turns_needed", "tiers_down"])
    need(Number.isInteger(p.step_down?.[k]) && p.step_down[k] > 0, `step_down.${k} must be a positive integer`);
  need(Number.isInteger(p.no_switch?.horizon_calls) && p.no_switch.horizon_calls > 0, "no_switch.horizon_calls must be a positive integer");
  need(Number.isInteger(p.same_file_edit_limit) && p.same_file_edit_limit > 1, "same_file_edit_limit must be an integer above 1");
  need(typeof p.cache_lifetime_seconds_default === "number", "cache_lifetime_seconds_default missing");
  need(Number.isInteger(p.after_failed_switch?.block_switching_turns), "after_failed_switch.block_switching_turns missing");
  need(typeof p.signature_guard === "boolean", "signature_guard must be true or false");
  need(typeof p.signature_bridge === "boolean", "signature_bridge must be true or false");
  need(p.cost_ceiling_per_task_usd === null || typeof p.cost_ceiling_per_task_usd === "number", "cost_ceiling_per_task_usd must be a number or null");
  return errs;
}

export function loadPolicy(path: string): Policy {
  const raw = parse(readFileSync(path, "utf8"));
  const errs = checkPolicy(raw);
  if (errs.length) throw new Error(`policy ${path} failed checks:\n- ${errs.join("\n- ")}`);
  for (const m of raw.allowed_models) m.id = m.id ?? m.model;
  return raw as Policy;
}

/** Tiers that have at least one model, cheapest first. */
export function usableTiers(p: Policy): Tier[] {
  return TIER_ORDER.filter((t) => p.tiers[t].length > 0);
}

/** Nearest usable tier at or above t; if none above, the highest usable tier. */
export function snapUp(p: Policy, t: Tier): Tier {
  const u = usableTiers(p);
  return u.find((x) => tierIndex(x) >= tierIndex(t)) ?? u[u.length - 1];
}

/** Nearest usable tier at or below t; if none below, the lowest usable tier. */
export function snapDown(p: Policy, t: Tier): Tier {
  const u = usableTiers(p);
  return [...u].reverse().find((x) => tierIndex(x) <= tierIndex(t)) ?? u[0];
}

/** Move n usable tiers up (n > 0) or down (n < 0) from t, clamped. */
export function moveTier(p: Policy, t: Tier, n: number): Tier {
  const u = usableTiers(p);
  const i = u.indexOf(snapUp(p, t));
  return u[Math.max(0, Math.min(u.length - 1, i + n))];
}

export function entryById(p: Policy, id: string): ModelEntry | undefined {
  return p.allowed_models.find((m) => (m.id ?? m.model) === id);
}

/** The first entry of the tier (after snapping to a usable tier). */
export function modelForTier(p: Policy, t: Tier): ModelEntry {
  const id = p.tiers[snapUp(p, t)][0];
  const e = entryById(p, id)!;
  return { ...e, id: e.id ?? e.model };
}

/** Tier of a physical model at a reasoning effort; with no exact match, the lowest tier using that model. */
export function tierOf(p: Policy, model: string, thinking?: string): Tier | undefined {
  const exact = TIER_ORDER.find((t) => p.tiers[t].some((id) => { const e = entryById(p, id); return e?.model === model && (thinking === undefined || e?.thinking === thinking); }));
  return exact ?? TIER_ORDER.find((t) => p.tiers[t].some((id) => entryById(p, id)?.model === model));
}

/** Kept for older callers: tier of a model at any effort. */
export function tierOfModel(p: Policy, model: string): Tier | undefined {
  return tierOf(p, model);
}
