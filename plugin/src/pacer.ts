// Provider budget pacer.
//
// Finding (11 Dec 2026): Gemini's free tier answers a request over its per-minute input-token
// limit with HTTP 429, and the message contains "billing" and "quota exceeded". Pi 1.8.0 treats
// both words as a permanent limit (pi-ai dist/utils/retry.js,
// NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN), so it does not retry even when Google asks for a
// 43-second wait, and the whole run ends. Pi's retry settings cannot change that.
//
// So the plugin keeps each model under its per-minute limits before sending: it estimates the
// request's input tokens, and if the last 60 seconds plus this request would go over the budget,
// it waits until enough of the window has passed. The wait is returned so it can be recorded and
// kept out of latency figures (Pi's call timer starts before this hook runs).
//
// The budget is per process. Several processes pacing themselves against one shared provider
// limit would add up past it (the "four-workers-one-limit" mechanism), so the budget is divided
// by `share` = the number of trials running at once.

export interface PaceLimit {
  tokens_per_minute?: number;
  requests_per_minute?: number;
}

export interface PaceResult {
  model: string;
  est_tokens: number;
  wait_ms: number;
  reason: string | null; // which budget made it wait
}

const WINDOW_MS = 60_000;

export function estimateTokens(payload: any): number {
  try {
    return Math.ceil(JSON.stringify(payload ?? "").length / 4);
  } catch {
    return 0;
  }
}

export function payloadModel(payload: any): string | undefined {
  const m = payload?.model;
  return typeof m === "string" ? m.replace(/^models\//, "") : undefined;
}

export class Pacer {
  private log = new Map<string, { t: number; tokens: number }[]>();
  private limits: Record<string, PaceLimit>;
  private share: number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private maxWaitMs: number;

  constructor(
    limits: Record<string, PaceLimit>,
    share = 1,
    now: () => number = Date.now,
    sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    maxWaitMs = 5 * 60_000,
  ) {
    this.limits = limits;
    this.share = share;
    this.now = now;
    this.sleep = sleep;
    this.maxWaitMs = maxWaitMs;
  }

  limitFor(model: string): PaceLimit | undefined {
    return this.limits[model];
  }

  /** Budget per minute for this process (limit divided by the number of processes sharing it). */
  budget(model: string): { tpm?: number; rpm?: number } {
    const l = this.limits[model];
    if (!l) return {};
    const s = Math.max(1, this.share);
    return {
      tpm: l.tokens_per_minute ? Math.floor(l.tokens_per_minute / s) : undefined,
      rpm: l.requests_per_minute ? Math.max(1, Math.floor(l.requests_per_minute / s)) : undefined,
    };
  }

  async wait(model: string, tokens: number): Promise<PaceResult> {
    const { tpm, rpm } = this.budget(model);
    const res: PaceResult = { model, est_tokens: tokens, wait_ms: 0, reason: null };
    if (!tpm && !rpm) return res;
    const entries = this.log.get(model) ?? [];
    this.log.set(model, entries);
    const start = this.now();
    for (;;) {
      const t = this.now();
      while (entries.length && t - entries[0].t >= WINDOW_MS) entries.shift();
      const used = entries.reduce((s, e) => s + e.tokens, 0);
      const overTokens = tpm !== undefined && entries.length > 0 && used + tokens > tpm;
      const overRequests = rpm !== undefined && entries.length + 1 > rpm;
      if ((!overTokens && !overRequests) || t - start >= this.maxWaitMs) break;
      res.reason = overRequests ? "requests_per_minute" : "tokens_per_minute";
      const until = entries[0].t + WINDOW_MS + 50;
      await this.sleep(Math.max(50, until - t));
    }
    res.wait_ms = this.now() - start;
    entries.push({ t: this.now(), tokens });
    return res;
  }
}
