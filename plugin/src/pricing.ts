// Estimates the cost of the next calls if the router stays on the current
// model or switches. Every number here is an ESTIMATE; the decision record
// stores the provider's reported usage next to it so the estimate can be checked.
// Prices are Pi catalog prices in USD per million tokens.

export interface Prices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface CacheState {
  warm: boolean;
  idle_seconds: number | null; // since the end of the latest response
  lifetime_seconds: number;
  reason: string;
}

export interface SwitchEstimate {
  prefix_tokens: number;
  output_tokens_per_call: number;
  stay_next_call_usd: number;
  switch_next_call_usd: number;
  switch_cost_usd: number; // extra paid on the first call after a switch because the cache is lost
  stay_horizon_usd: number;
  switch_horizon_usd: number;
  saving_over_horizon_usd: number; // positive = switching is cheaper over the horizon
  horizon_calls: number;
}

function lastResponse(messages: readonly any[]): any | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "assistant" && m.usage && m.stopReason !== "error" && m.stopReason !== "aborted") return m;
  }
  return undefined;
}

function charsOf(content: any): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((s: number, c: any) => s + (typeof c?.text === "string" ? c.text.length : 0), 0);
}

/** Tokens the next request resends: the latest request's input, its output, and anything added since (about 4 characters a token). */
export function prefixTokens(messages: readonly any[]): { prefix: number; out: number } {
  const last = lastResponse(messages);
  if (!last) {
    const chars = messages.reduce((s, m) => s + charsOf(m?.content), 0);
    return { prefix: Math.ceil(chars / 4), out: 0 };
  }
  const u = last.usage;
  const idx = messages.lastIndexOf(last);
  let addedChars = 0;
  for (let i = idx + 1; i < messages.length; i++) addedChars += charsOf(messages[i]?.content);
  return { prefix: u.input + u.cacheRead + u.cacheWrite + u.output + Math.ceil(addedChars / 4), out: u.output };
}

export function cacheState(messages: readonly any[], now: number, lifetimeSeconds: number, compactedSinceLastCall: boolean): CacheState {
  if (compactedSinceLastCall) return { warm: false, idle_seconds: null, lifetime_seconds: lifetimeSeconds, reason: "after_compaction" };
  const last = lastResponse(messages);
  if (!last) return { warm: false, idle_seconds: null, lifetime_seconds: lifetimeSeconds, reason: "no_previous_call" };
  const end = last.timestamp + (last.durationMs ?? 0);
  const idle = Math.max(0, (now - end) / 1000);
  return idle < lifetimeSeconds
    ? { warm: true, idle_seconds: idle, lifetime_seconds: lifetimeSeconds, reason: "within_lifetime" }
    : { warm: false, idle_seconds: idle, lifetime_seconds: lifetimeSeconds, reason: "cache_cold_after_idle" };
}

const M = 1_000_000;

/**
 * keepsCache: the change keeps the provider's prompt cache (a change of reasoning effort on the
 * same model). This is an assumption, checked after the call against the cached tokens the
 * provider reports (decision record: outcome.usage.cache_read).
 */
export function estimateSwitch(prefix: number, out: number, cur: Prices, next: Prices, warm: boolean, horizon: number, keepsCache = false): SwitchEstimate & { keeps_cache_assumed: boolean } {
  const stayFirst = (prefix * (warm ? cur.cacheRead : cur.input) + out * cur.output) / M;
  const stayLater = (prefix * cur.cacheRead + out * cur.output) / M;
  const switchFirst = keepsCache
    ? (prefix * (warm ? next.cacheRead : next.input) + out * next.output) / M
    : (prefix * (next.input + next.cacheWrite) + out * next.output) / M;
  const switchLater = (prefix * next.cacheRead + out * next.output) / M;
  const stayH = stayFirst + (horizon - 1) * stayLater;
  const switchH = switchFirst + (horizon - 1) * switchLater;
  return {
    prefix_tokens: prefix,
    output_tokens_per_call: out,
    stay_next_call_usd: stayFirst,
    switch_next_call_usd: switchFirst,
    switch_cost_usd: switchFirst - switchLater,
    stay_horizon_usd: stayH,
    switch_horizon_usd: switchH,
    saving_over_horizon_usd: stayH - switchH,
    horizon_calls: horizon,
    keeps_cache_assumed: keepsCache,
  };
}

/** Cost so far in this task, from the usage Pi recorded on each response. */
export function spentSoFar(messages: readonly any[]): number {
  let u = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.role === "user") { u = i; break; }
  let s = 0;
  for (let i = u + 1; i < messages.length; i++) s += messages[i]?.role === "assistant" ? messages[i].usage?.cost?.total ?? 0 : 0;
  return s;
}
