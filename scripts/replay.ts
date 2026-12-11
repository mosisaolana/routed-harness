// Policy replay: re-run the plugin's own decide() over recorded decision
// records, under a changed policy, and compare with what was decided live.
//
//   node scripts/replay.ts --policy replay/policy-v0.8.yaml traces/D/*/*.jsonl
//
// What it measures: for each recorded call, the decision the new policy would
// have made FROM THE SAME STATE (same signals, cache, prices, engine advice).
// What it cannot measure: what would have happened next. After the first
// changed decision the real run would have taken a different path, so the cost
// figures are a next-call estimate per decision, not a re-run of the task.
import { readFileSync } from "node:fs";
import { loadPolicy, type Tier } from "../plugin/src/policy.ts";
import { decide } from "../plugin/src/decide.ts";
import { rulesEngine } from "../plugin/src/engines.ts";

const args = process.argv.slice(2);
const pi = args.indexOf("--policy");
if (pi < 0 || !args[pi + 1]) {
  console.error("usage: node scripts/replay.ts --policy <policy.yaml> [--json] <trace.jsonl>...");
  process.exit(1);
}
const policy = loadPolicy(args[pi + 1]);
const asJson = args.includes("--json");
const files = args.filter((a, i) => i !== pi && i !== pi + 1 && a !== "--json");

interface Row { file: string; call: number; live: Tier; replay: Tier; liveRules: string[]; replayRules: string[]; liveCost: number | null; replayCost: number | null; outcome?: string }
const rows: Row[] = [];
let skipped = 0;

function nextCallCost(r: any, t: Tier): number | null {
  const e = r.estimates_by_tier?.[t];
  if (!e) return null;
  return t === r.current.tier ? e.stay_next_call_usd : e.switch_next_call_usd;
}

for (const f of files) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.type !== "decision" || !r.engine_input || !r.estimates_by_tier) { if (r.type === "decision") skipped++; continue; }
    // The rules engine reads the policy's step thresholds, so re-ask it under the
    // new policy. Other engines do not read the policy: reuse their recorded advice.
    // Policy v0.8 counts failure signals only from the first edit (or from turn or_turn).
    // Records written before v0.8 do not carry first_edit_turn; for them, "no edit yet" is read
    // from max_edits_one_file == 0. Signals from pre-edit turns that are still inside the window
    // just after the first edit cannot be separated: those few decisions keep their live counts.
    const gate = policy.step_up.count_signals_from;
    const ei = { ...r.engine_input };
    if (gate?.first_edit && ei.first_edit_turn === undefined && (ei.max_edits_one_file ?? 0) === 0 && (ei.turns ?? 0) < gate.or_turn) {
      ei.signal_counts = Object.fromEntries(Object.keys(ei.signal_counts ?? {}).map((k) => [k, 0]));
      ei.signals_in_window = 0;
    }
    const advice = r.engine === "rules"
      ? rulesEngine.advise({ features: ei, currentTier: r.current.tier, stepUpSignalsNeeded: policy.step_up.signals_needed, stepDownProgressNeeded: policy.step_down.progress_turns_needed })
      : r.engine_output;
    const d = decide({
      policy,
      reason: r.reason,
      currentTier: r.current.tier,
      advice,
      features: { ...ei, floors_touched: r.floors_touched ?? r.engine_input.floors_touched ?? [] },
      cache: r.cache,
      spentUsd: r.spent_usd_so_far ?? 0,
      call: r.call,
      blockedUntilCall: r.blocked_until_call ?? 0,
      retry: r.retry ?? undefined,
      startOfSubtask: false,
      estimate: (t) => r.estimates_by_tier?.[t] ?? undefined,
      signatureUnsafe: (t) => !!r.signature_unsafe_by_tier?.[t],
    });
    rows.push({
      file: f, call: r.call, live: r.chosen.tier, replay: d.tier, liveRules: r.rules, replayRules: d.rules,
      liveCost: nextCallCost(r, r.chosen.tier), replayCost: nextCallCost(r, d.tier), outcome: r.task_outcome?.classification,
    });
  }
}

const changed = rows.filter((x) => x.live !== x.replay);
const sum = (xs: (number | null)[]) => xs.reduce((s: number, x) => s + (x ?? 0), 0);
const summary = {
  policy_version: policy.version,
  traces: files.length,
  decisions: rows.length,
  skipped_old_records: skipped,
  decisions_changed: changed.length,
  live_switches: rows.filter((x) => x.live !== undefined).length ? undefined : 0,
  changed_up: changed.filter((x) => ["cheap", "mid", "strong"].indexOf(x.replay) > ["cheap", "mid", "strong"].indexOf(x.live)).length,
  changed_down: changed.filter((x) => ["cheap", "mid", "strong"].indexOf(x.replay) < ["cheap", "mid", "strong"].indexOf(x.live)).length,
  live_next_call_cost_usd: sum(rows.map((x) => x.liveCost)),
  replay_next_call_cost_usd: sum(rows.map((x) => x.replayCost)),
  note: "Per-decision next-call estimates from the same state; not a re-run of the tasks.",
};
delete (summary as any).live_switches;

if (asJson) console.log(JSON.stringify({ summary, changed }, null, 2));
else {
  console.log(`Replay under policy ${policy.version}: ${rows.length} decisions in ${files.length} traces, ${changed.length} changed (${summary.changed_up} up, ${summary.changed_down} down); ${skipped} old records skipped.`);
  console.log(`Next-call cost, summed: live $${summary.live_next_call_cost_usd.toFixed(5)}, replay $${summary.replay_next_call_cost_usd.toFixed(5)} (estimate).`);
  for (const c of changed.slice(0, 40)) console.log(`  ${c.file.split("/").pop()} call ${c.call}: ${c.live} -> ${c.replay} | replay rules: ${c.replayRules.join(", ")}${c.outcome ? ` | task ${c.outcome}` : ""}`);
}
