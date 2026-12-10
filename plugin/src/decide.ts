// The policy decides. Pure function: same inputs, same decision.
// Order matters and follows POLICY.md: engine advice first, then the rules that
// can hold a switch back, and the floors LAST so nothing can go below them.
import type { Advice } from "./engines.ts";
import type { Features } from "./signals.ts";
import type { CacheState, SwitchEstimate } from "./pricing.ts";
import { type Policy, type Tier, moveTier, snapDown, snapUp, tierIndex } from "./policy.ts";

export interface DecideInput {
  policy: Policy;
  reason: "user" | "continuation" | "retry";
  currentTier: Tier;
  advice: Advice;
  features: Features;
  cache: CacheState;
  spentUsd: number;
  call: number; // index of this routed call in the session (0-based)
  blockedUntilCall: number; // no switching while call < this
  retry?: { failedIsFirstAfterSwitch: boolean; revertTier?: Tier; errorMessage?: string };
  startOfSubtask: boolean;
  /** Price the switch to a candidate tier; undefined if prices are unknown. */
  estimate: (to: Tier) => SwitchEstimate | undefined;
  /** True if switching to this tier would break the signature rule now. */
  signatureUnsafe: (to: Tier) => boolean;
}

export interface Decision {
  tier: Tier;
  switched: boolean;
  rules: string[]; // every rule that changed or held the decision, in order
  blockedUntilCall: number;
  estimate?: SwitchEstimate;
  cheap_moment?: string;
}

const higher = (a: Tier, b: Tier) => (tierIndex(a) >= tierIndex(b) ? a : b);

export function decide(i: DecideInput): Decision {
  const p = i.policy;
  const rules: string[] = [];
  const cur = snapUp(p, i.currentTier);
  let blocked = i.blockedUntilCall;

  // Rule 10 (failed switch) and rule 9 (provider errors are not difficulty).
  if (i.reason === "retry") {
    if (i.retry?.failedIsFirstAfterSwitch && p.after_failed_switch.revert_to_previous_model && i.retry.revertTier) {
      blocked = i.call + p.after_failed_switch.block_switching_turns;
      let t = snapUp(p, i.retry.revertTier);
      const f = applyFloors(p, i.features, t, rules);
      rules.unshift("failed_switch_revert");
      return { tier: f, switched: f !== cur, rules, blockedUntilCall: blocked };
    }
    rules.push("retry_stay_on_failed_model");
    const f = applyFloors(p, i.features, cur, rules);
    return { tier: f, switched: f !== cur, rules, blockedUntilCall: blocked };
  }

  // Advice below the current tier rounds down to a usable tier (so "mid" with an
  // empty mid tier means "cheaper than strong"); advice above rounds up.
  let target = tierIndex(i.advice.tier) < tierIndex(cur) ? snapDown(p, i.advice.tier) : snapUp(p, i.advice.tier);
  rules.push(`engine_advice:${target}`);

  // Rule 5: step up.
  if (i.features.signals_in_window >= p.step_up.signals_needed) {
    const up = moveTier(p, cur, p.step_up.tiers_up);
    if (tierIndex(up) > tierIndex(target)) target = up;
    rules.push("step_up");
  }

  // Rule 6: a step down must be earned.
  if (tierIndex(target) < tierIndex(cur)) {
    if (i.features.progress_streak >= p.step_down.progress_turns_needed) {
      target = higher(target, moveTier(p, cur, -p.step_down.tiers_down));
      rules.push("step_down");
    } else {
      target = cur;
      rules.push("step_down_not_earned");
    }
  }

  // Rule 2: cost ceiling blocks a step up.
  if (p.cost_ceiling_per_task_usd !== null && i.spentUsd >= p.cost_ceiling_per_task_usd && tierIndex(target) > tierIndex(cur)) {
    target = cur;
    rules.push("cost_ceiling");
  }

  // Rule 10: no switching for a few calls after a failed switch.
  if (target !== cur && i.call < blocked) {
    target = cur;
    rules.push("failed_switch_block");
  }

  // Rules 7 and 8: no-switch test for saving-driven switches, unless the cache is already cold.
  let estimate: SwitchEstimate | undefined;
  let cheap: string | undefined;
  if (target !== cur) {
    estimate = i.estimate(target);
    if (i.startOfSubtask) cheap = "start_of_subtask";
    else if (!i.cache.warm && p.no_switch.cheap_moments.includes(i.cache.reason)) cheap = i.cache.reason;
    const appliesToThis = p.no_switch.applies_to === "all" || (p.no_switch.applies_to === "step_down" && tierIndex(target) < tierIndex(cur));
    if (appliesToThis && !cheap && i.cache.warm) {
      if (!estimate) {
        target = cur;
        rules.push("no_switch:prices_unknown");
      } else if (estimate.saving_over_horizon_usd <= 0) {
        target = cur;
        rules.push("no_switch:saving_below_switch_cost");
      }
    }
    if (cheap) rules.push(`cheap_moment:${cheap}`);
  }

  // Signature guard (from the 8 Dec finding): never switch mid tool-call chain onto a model that will reject it.
  if (target !== cur && p.signature_guard && i.reason === "continuation" && i.signatureUnsafe(target)) {
    target = cur;
    rules.push("signature_guard");
  }

  // Rule 3: latency target is not checked yet (value is open in the policy).
  if (p.latency_target_seconds !== null) rules.push("latency_target_not_implemented");

  // Rule 4: floors, last.
  target = applyFloors(p, i.features, target, rules);

  return { tier: target, switched: target !== cur, rules, blockedUntilCall: blocked, estimate, cheap_moment: cheap };
}

function applyFloors(p: Policy, f: Features, t: Tier, rules: string[]): Tier {
  let out = t;
  for (const fl of p.floors) {
    if (!f.floors_touched.includes(fl.path_prefix)) continue;
    const min = snapUp(p, fl.minimum_tier);
    if (tierIndex(min) > tierIndex(out)) {
      out = min;
      rules.push(`floor:${fl.path_prefix}`);
    }
  }
  return out;
}
