// Bundles the plugin into dist/ for the Harbor task container:
// one file (yaml included), the policy, and the engine weights. No npm install needed there.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/engines", { recursive: true });
await build({ entryPoints: ["router.ts"], bundle: true, platform: "node", format: "esm", target: "node22", outfile: "dist/router.js", logLevel: "warning", external: ["typebox"] }); // typebox is supplied by Pi at load time
cpSync("../policy/policy.yaml", "dist/policy.yaml");
cpSync("engines/score-weights.json", "dist/engines/score-weights.json");
const h = (f) => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 12);
writeFileSync("dist/BUILD.json", JSON.stringify({ built: new Date().toISOString(), router_js: h("dist/router.js"), policy: h("dist/policy.yaml"), weights: h("dist/engines/score-weights.json") }, null, 2) + "\n");
console.log("built dist/", readFileSync("dist/BUILD.json", "utf8"));
