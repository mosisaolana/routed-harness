// Engines give advice only. The policy (decide.ts) has the last word.
// Every engine implements the same interface, so one can replace another
// without touching the policy file or decide.ts.
import { readFileSync } from "node:fs";
import type { Features } from "./signals.ts";
import type { Tier } from "./policy.ts";

export interface EngineInput {
  features: Features;
  currentTier: Tier;
  stepUpSignalsNeeded: number;
  stepDownProgressNeeded: number;
}

export interface Advice {
  tier: Tier;
  confidence: number; // 0..1
  reason: string;
}

export interface Engine {
  name: string;
  advise(input: EngineInput): Advice;
}

const UP: Record<Tier, Tier> = { cheap: "mid", mid: "strong", strong: "strong" };
const DOWN: Record<Tier, Tier> = { cheap: "cheap", mid: "cheap", strong: "mid" };

/** Engine 1: no LLM, plain rules over the session features. */
export const rulesEngine: Engine = {
  name: "rules",
  advise({ features: f, currentTier, stepUpSignalsNeeded, stepDownProgressNeeded }) {
    if (f.signals_in_window >= stepUpSignalsNeeded)
      return { tier: UP[currentTier], confidence: Math.min(1, 0.5 + 0.15 * f.signals_in_window), reason: `${f.signals_in_window} failure signals in last ${f.window} turns` };
    if (f.progress_streak >= stepDownProgressNeeded)
      return { tier: DOWN[currentTier], confidence: 0.6, reason: `${f.progress_streak} progress turns in a row` };
    return { tier: currentTier, confidence: 0.5, reason: "no rule fired" };
  },
};

export interface ScoreWeights {
  version: string;
  note: string;
  bias: number;
  weights: Record<string, number>;
  thresholds: { mid: number; strong: number };
}

/**
 * Engine 2: a logistic score over the same features, with weights in a JSON
 * file. The weights are hand-set until they are fitted on the tuning set.
 * The score is a guess at "this task needs a stronger model", from 0 to 1.
 */
export function scoreEngine(weightsPath: string): Engine {
  const w: ScoreWeights = JSON.parse(readFileSync(weightsPath, "utf8"));
  return {
    name: `score@${w.version}`,
    advise({ features: f }) {
      const x: Record<string, number> = {
        failed_command: f.signal_counts.failed_command ?? 0,
        failing_tests: f.signal_counts.failing_tests ?? 0,
        same_file_edited_repeatedly: f.signal_counts.same_file_edited_repeatedly ?? 0,
        no_progress_turn: f.signal_counts.no_progress_turn ?? 0,
        progress_streak: f.progress_streak,
        log_turns: Math.log1p(f.turns),
        log_prompt_chars: Math.log1p(f.prompt_chars),
      };
      let z = w.bias;
      for (const [k, v] of Object.entries(w.weights)) z += v * (x[k] ?? 0);
      const s = 1 / (1 + Math.exp(-z));
      const tier: Tier = s >= w.thresholds.strong ? "strong" : s >= w.thresholds.mid ? "mid" : "cheap";
      const edge = tier === "strong" ? s - w.thresholds.strong : tier === "mid" ? Math.min(s - w.thresholds.mid, w.thresholds.strong - s) : w.thresholds.mid - s;
      return { tier, confidence: Math.min(1, 0.5 + Math.abs(edge)), reason: `score ${s.toFixed(3)}` };
    },
  };
}

/** A broken engine must never break a session: wrap it so errors become "stay". */
export function safeAdvise(e: Engine, input: EngineInput): Advice & { error?: string } {
  try {
    const a = e.advise(input);
    if (!a || !["cheap", "mid", "strong"].includes(a.tier)) throw new Error(`engine returned ${JSON.stringify(a)}`);
    return a;
  } catch (err: any) {
    return { tier: input.currentTier, confidence: 0, reason: "engine failed, kept current tier", error: String(err?.message ?? err) };
  }
}
