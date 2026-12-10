// Reads difficulty signals from the conversation Pi passes to route().
// Pure functions over plain message objects, so they can be tested without Pi.

export interface TurnInfo {
  index: number; // 0-based assistant turn since the last user message
  failed_command: boolean;
  failing_tests: boolean;
  same_file_edited_repeatedly: boolean;
  no_progress_turn: boolean;
  progress: boolean;
  edited: string[];
}

export interface Features {
  turns: number; // assistant turns since the last user message
  window: number;
  signal_counts: Record<string, number>; // per signal, occurrences in the window
  signals_in_window: number; // sum of the counts above, for enabled signals only
  progress_streak: number; // progress turns in a row, ending at the latest turn
  max_edits_one_file: number;
  floors_touched: string[]; // floor path prefixes touched or named
  prompt_chars: number; // length of the latest user message
  tool_calls: number;
}

const TEST_CMD = /\b(pytest|py\.test|python[0-9.]* -m (pytest|unittest)|tox|nox|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|go test|cargo test|mvn( -\S+)* test|gradle(w)? test|rspec|phpunit|ctest|make (test|check))\b/;
const TEST_FAIL_TEXT = /(\b\d+ (failed|errors?)\b|\bFAILED\b|\bFAIL[: ]|\bTests? failed\b|AssertionError|\bERROR\b)/;
const EDIT_TOOLS = new Set(["edit", "write", "multi_edit", "apply_patch"]);

function textOf(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c: any) => (c?.type === "text" ? c.text ?? "" : "")).join("\n");
}

function lastUserIndex(messages: readonly any[]): number {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.role === "user") return i;
  return -1;
}

export function analyse(
  messages: readonly any[],
  opts: { window: number; editLimit: number; enabled: string[]; floorPrefixes: string[] },
): { features: Features; turns: TurnInfo[] } {
  const u = lastUserIndex(messages);
  const prompt = u >= 0 ? textOf(messages[u].content) : "";
  const results = new Map<string, any>();
  for (let i = u + 1; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role === "toolResult") results.set(m.toolCallId, m);
  }

  const seenCalls = new Set<string>();
  const editsPerFile = new Map<string, number[]>(); // file -> turn indexes
  const floorsTouched = new Set<string>();
  const turns: TurnInfo[] = [];
  let toolCalls = 0;

  for (const f of opts.floorPrefixes) if (prompt.includes(f)) floorsTouched.add(f);

  for (let i = u + 1; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role !== "assistant") continue;
    const calls = (Array.isArray(m.content) ? m.content : []).filter((c: any) => c?.type === "toolCall");
    const t: TurnInfo = {
      index: turns.length,
      failed_command: false,
      failing_tests: false,
      same_file_edited_repeatedly: false,
      no_progress_turn: false,
      progress: false,
      edited: [],
    };
    let repeated = 0;
    let goodEdit = false;
    let goodTests = false;
    for (const c of calls) {
      toolCalls++;
      const args = c.arguments ?? {};
      const key = `${c.name}:${JSON.stringify(args)}`;
      if (seenCalls.has(key)) repeated++;
      seenCalls.add(key);
      const r = results.get(c.id);
      const argText = JSON.stringify(args);
      for (const f of opts.floorPrefixes) if (argText.includes(f)) floorsTouched.add(f);

      if (c.name === "bash") {
        const cmd = String(args.command ?? "");
        const out = textOf(r?.content);
        const isTest = TEST_CMD.test(cmd);
        if (isTest) {
          if (r && (r.isError || TEST_FAIL_TEXT.test(out))) t.failing_tests = true;
          else if (r) goodTests = true;
        } else if (r?.isError) {
          t.failed_command = true;
        }
      }
      if (EDIT_TOOLS.has(c.name)) {
        const p = String(args.path ?? args.file_path ?? "");
        if (p) {
          t.edited.push(p);
          const list = editsPerFile.get(p) ?? [];
          list.push(t.index);
          editsPerFile.set(p, list);
        }
        if (r && !r.isError) goodEdit = true;
      }
    }
    t.no_progress_turn = calls.length > 0 && repeated === calls.length;
    turns.push(t);
    // progress is decided after the repeated-edit check below
    (t as any)._good = goodEdit || goodTests;
  }

  // same file edited repeatedly: within the window ending at each turn
  for (const t of turns) {
    for (const p of t.edited) {
      const n = (editsPerFile.get(p) ?? []).filter((x) => x <= t.index && x > t.index - opts.window).length;
      if (n >= opts.editLimit) t.same_file_edited_repeatedly = true;
    }
    const anyFail = t.failed_command || t.failing_tests || t.same_file_edited_repeatedly || t.no_progress_turn;
    t.progress = (t as any)._good && !anyFail;
    delete (t as any)._good;
  }

  const win = turns.slice(-opts.window);
  const names = ["failed_command", "failing_tests", "same_file_edited_repeatedly", "no_progress_turn"];
  const counts: Record<string, number> = {};
  for (const n of names) counts[n] = win.filter((t) => (t as any)[n]).length;
  const inWindow = names.filter((n) => opts.enabled.includes(n)).reduce((s, n) => s + counts[n], 0);
  let streak = 0;
  for (let i = turns.length - 1; i >= 0 && turns[i].progress; i--) streak++;
  let maxEdits = 0;
  for (const l of editsPerFile.values()) maxEdits = Math.max(maxEdits, l.length);

  return {
    turns,
    features: {
      turns: turns.length,
      window: opts.window,
      signal_counts: counts,
      signals_in_window: inWindow,
      progress_streak: streak,
      max_edits_one_file: maxEdits,
      floors_touched: [...floorsTouched],
      prompt_chars: prompt.length,
      tool_calls: toolCalls,
    },
  };
}
