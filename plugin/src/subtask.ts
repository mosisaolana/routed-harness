// Level 2 of routing: a sub-task handed to a fresh Pi process with a written spec.
//
// The child receives ONLY the spec this module writes (task, files, what to report),
// not the parent's history. Its context starts empty, so its cache is cold: the cheap
// moment to choose a different model. The parent's context is not touched.
//
// Process handling follows Pi's own example extension
// (examples/extensions/subagent/index.ts in @earendil-works/pi-coding-agent 1.8.0):
// a child `pi --mode json -p --no-session` whose message_end events carry usage.
// Differences, written here: one task per call, the model and effort come from the
// routing policy, extensions are off in the child (no router inside the router),
// and every sub-task writes a decision record.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";

export interface SubtaskSpec {
  task: string;
  files?: string[];
  done_when?: string;
}

export interface SubtaskResult {
  ok: boolean;
  text: string;
  turns: number;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
  model?: string;
  stopReason?: string;
  error?: string;
  durationMs: number;
  specChars: number;
}

/** The written spec the child receives. This is all the context it gets. */
export function writeSpec(s: SubtaskSpec): string {
  const lines = [
    "You are a sub-agent working on one self-contained piece of a larger coding task.",
    "You do not see the parent's conversation; everything you need is below.",
    "",
    "## Task",
    s.task.trim(),
  ];
  if (s.files?.length) lines.push("", "## Files to start from", ...s.files.map((f) => `- ${f}`));
  if (s.done_when) lines.push("", "## Done when", s.done_when.trim());
  lines.push(
    "",
    "## Report back",
    "End with a short report: what you found or changed, the exact files and lines touched,",
    "commands you ran and their result, and anything the parent must still check.",
  );
  return lines.join("\n");
}

function piInvocation(args: string[]): { command: string; args: string[] } {
  const script = process.argv[1];
  if (script && existsSync(script)) return { command: process.execPath, args: [script, ...args] };
  const exec = basename(process.execPath).toLowerCase();
  if (!/^(node|bun)(\.exe)?$/.test(exec)) return { command: process.execPath, args };
  return { command: "pi", args };
}

export function runSubtask(
  spec: string,
  opts: { model: string; thinking: string; cwd: string; timeoutSeconds: number; signal?: AbortSignal },
): Promise<SubtaskResult> {
  const started = Date.now();
  const res: SubtaskResult = {
    ok: false,
    text: "",
    turns: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
    durationMs: 0,
    specChars: spec.length,
  };
  // ROUTER_SUBTASK_ARGS: extra child arguments, used only by the mock end-to-end test
  // (to load the mock provider). Not set in graded runs.
  const extra = (process.env.ROUTER_SUBTASK_ARGS ?? "").split(" ").filter(Boolean);
  const args = ["--mode", "json", "-p", "--no-session", "--no-extensions", ...extra, "--model", opts.model, "--thinking", opts.thinking, spec];
  return new Promise((resolve) => {
    const inv = piInvocation(args);
    let buf = "";
    let stderr = "";
    let lastText = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (err?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      res.durationMs = Date.now() - started;
      res.text = lastText;
      if (err) res.error = err;
      res.ok = !err && res.stopReason !== "error" && res.stopReason !== "aborted";
      if (!res.ok && !res.error) res.error = stderr.slice(-500) || `stop reason ${res.stopReason}`;
      resolve(res);
    };
    const line = (l: string) => {
      if (!l.trim()) return;
      let ev: any;
      try { ev = JSON.parse(l); } catch { return; }
      if (ev?.type !== "message_end" || ev.message?.role !== "assistant") return;
      const m = ev.message;
      res.turns++;
      res.usage.input += m.usage?.input ?? 0;
      res.usage.output += m.usage?.output ?? 0;
      res.usage.cacheRead += m.usage?.cacheRead ?? 0;
      res.usage.cacheWrite += m.usage?.cacheWrite ?? 0;
      res.usage.cost += m.usage?.cost?.total ?? 0;
      res.model = `${m.provider}/${m.model}`;
      res.stopReason = m.stopReason;
      const t = (m.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => c.text).join("\n").trim();
      if (t) lastText = t;
      if (m.stopReason === "error") res.error = String(m.errorMessage ?? "").slice(0, 500);
    };
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(inv.command, inv.args, { cwd: opts.cwd, shell: false, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    } catch (e: any) {
      return done(`spawn failed: ${e?.message ?? e}`);
    }
    timer = setTimeout(() => { proc.kill("SIGTERM"); done(`timed out after ${opts.timeoutSeconds}s`); }, opts.timeoutSeconds * 1000);
    opts.signal?.addEventListener("abort", () => { proc.kill("SIGTERM"); done("aborted by parent"); }, { once: true });
    proc.stdout?.on("data", (d) => {
      const parts = (buf + d.toString()).split("\n");
      buf = parts.pop() ?? "";
      parts.forEach(line);
    });
    proc.stderr?.on("data", (d) => { stderr += d.toString(); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    proc.on("error", (e) => done(`process error: ${e.message}`));
    proc.on("close", (code) => {
      if (buf.trim()) line(buf);
      done(code === 0 ? undefined : `exit code ${code}`);
    });
  });
}
