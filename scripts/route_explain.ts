// Print the plugin's own /route explain text for recorded decisions, and the receipt of each task.
// It calls explain() and receiptText() from the frozen plugin code, so the output is exactly what
// /route explain and /route receipt show in Pi for the same records.
//
//   node --no-warnings scripts/route_explain.ts traces/D/<job>/*.jsonl > runs/D/<job>/route_explain.txt
//   node --no-warnings scripts/route_explain.ts --sample 5 --seed 20261212 traces/D/<job>/*.jsonl
//
// --sample N picks N decision records at random (seeded), the way the interview draws them.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";

// router.ts imports Pi's own packages (typebox), which are not installed outside Pi. So instead of
// importing it, take the text of its explain() function from the frozen file, unchanged, and run it.
const routerSrc = readFileSync(fileURLToPath(new URL("../plugin/router.ts", import.meta.url)), "utf8");
const start = routerSrc.indexOf("export function explain(");
const end = routerSrc.indexOf("\n}\n", start);
if (start < 0 || end < 0) throw new Error("explain() not found in plugin/router.ts");
const fnText = stripTypeScriptTypes(routerSrc.slice(start, end + 2).replace("export function", "function"));
const explain: (r: any) => string = new Function(`${fnText}; return explain;`)();
import { receiptText } from "../plugin/src/records.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const sample = opt("--sample") ? Number(opt("--sample")) : 0;
let seed = Number(opt("--seed") ?? 20261212);
const files = args.filter((a, i) => !a.startsWith("--") && !["--sample", "--seed"].includes(args[i - 1]));
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

const all: { file: string; r: any }[] = [];
const receipts: { file: string; r: any }[] = [];
for (const f of files) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let r: any; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === "decision" && r.chosen && r.engine_output) all.push({ file: f, r });
    if (r.type === "receipt") receipts.push({ file: f, r });
  }
}
let picked = all;
if (sample > 0) {
  const pool = [...all]; picked = [];
  while (picked.length < sample && pool.length) picked.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
}
let last = "";
for (const { file, r } of picked) {
  const name = basename(file, ".jsonl");
  if (name !== last) { console.log(`\n== ${name}${r.task_outcome ? ` (task ${r.task_outcome.classification})` : ""}`); last = name; }
  console.log(`  [decision id ${r.id}] ${explain(r)}`);
  // Not part of /route explain: the record's own estimate for every tier, so "what staying on the
  // previous model would have cost" can be read off directly (estimates_by_tier, logged before the call).
  const e = r.estimates_by_tier ?? {};
  const tiers = Object.keys(e).filter((t) => e[t]);
  if (tiers.length) {
    const cur = r.current?.tier;
    const parts = tiers.map((t) => `${t}${t === cur ? " (stay)" : ""} $${(t === cur ? e[t].stay_next_call_usd : e[t].switch_next_call_usd).toFixed(5)}`);
    const rep = r.outcome?.cost_usd != null ? `; reported cost of the call made: $${r.outcome.cost_usd.toFixed(5)}` : "";
    console.log(`      record: next-call estimate by tier, logged before the call: ${parts.join(", ")}${rep}`);
  }
}
if (!sample) {
  console.log("\n== Receipts (/route receipt)");
  for (const { file, r } of receipts) { console.log(`\n-- ${basename(file, ".jsonl")}`); console.log(receiptText(r)); }
}
