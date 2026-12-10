// Thought signatures and model switches on Google models.
//
// Observed 8 Dec (tests/midrun) and 10 Dec (jobs/smoke-routed-pyjwt): after a
// switch between two Gemini models in the middle of a tool-call chain, the
// next request failed with HTTP 400 "Function call is missing a
// thought_signature". Cause, read in Pi 1.8.0 (pi-ai dist/api/google-shared.js,
// toolCall branch): Pi drops the thought signature of every tool call that was
// written by a different provider/model before it sends the history.
// Gemini 3 models reject a request when the first function call of any step in
// the current turn has no signature (Google, Gemini API "Thought signatures").
//
// Google documents a last-resort value, "skip_thought_signature_validator",
// that can be put in place of a missing signature; the same page warns it can
// lower model quality. The bridge below adds it, only where a signature is
// missing, only in the current turn, and the plugin logs every use.

export const SKIP_SIGNATURE = "skip_thought_signature_validator";

/** True if a tool call after the last user message was written by a model other than provider/id. */
export function foreignToolCallInChain(messages: readonly any[], provider: string, id: string): boolean {
  let u = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]?.role === "user") { u = i; break; }
  for (let i = u + 1; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    const hasCall = m.content.some((c: any) => c?.type === "toolCall");
    if (hasCall && (m.provider !== provider || m.model !== id)) return true;
  }
  return false;
}

/** Start of the current turn in a Google payload: the last user content that is real text, not a function response. */
function currentTurnStart(contents: any[]): number {
  for (let i = contents.length - 1; i >= 0; i--) {
    const c = contents[i];
    if (c?.role !== "user" || !Array.isArray(c.parts)) continue;
    const isFnResponse = c.parts.some((p: any) => p && "functionResponse" in p);
    if (!isFnResponse) return i;
  }
  return -1;
}

/**
 * Returns a copy of a Google generateContent payload in which the first
 * functionCall part of each model step in the current turn has a thought
 * signature, using SKIP_SIGNATURE where one is missing. Other payloads are
 * returned unchanged. `added` counts the parts that were changed.
 */
export function bridgeSignatures(payload: any): { payload: any; added: number } {
  const contents = payload?.contents;
  if (!Array.isArray(contents)) return { payload, added: 0 };
  const start = currentTurnStart(contents);
  let added = 0;
  const out = contents.map((c: any, i: number) => {
    if (i <= start || c?.role !== "model" || !Array.isArray(c.parts)) return c;
    const k = c.parts.findIndex((p: any) => p && p.functionCall);
    if (k < 0 || c.parts[k].thoughtSignature) return c;
    added++;
    const parts = c.parts.slice();
    parts[k] = { ...parts[k], thoughtSignature: SKIP_SIGNATURE };
    return { ...c, parts };
  });
  return added ? { payload: { ...payload, contents: out }, added } : { payload, added: 0 };
}
