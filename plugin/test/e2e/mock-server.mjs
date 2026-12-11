// Scripted OpenAI-compatible server. Each request gets the next scripted reply.
// It logs the model named in every request, so we can see when a switch lands.
import http from "node:http";
import { appendFileSync } from "node:fs";
const LOG = process.env.MOCK_LOG ?? "mock-requests.jsonl";
const FAIL_ON = process.env.MOCK_FAIL_MODEL; // reply 503 once to the first request for this model
let failedOnce = false;
const script = [
  { tool: "bash", args: { command: "ls does-not-exist" } },
  { tool: "bash", args: { command: "python -m pytest -q" } },
  { tool: "edit", args: { path: "app.py", oldText: "a", newText: "b" } },
  { tool: "edit", args: { path: "app2.py", oldText: "a", newText: "b" } },
  { tool: "bash", args: { command: "true" } },
  { text: "Done." },
];
if (process.env.MOCK_SCRIPT === "subtask") script.splice(0, script.length,
  { tool: "subtask", args: { task: "Find where the failing test lives and report the traceback", files: ["app.py"], done_when: "traceback reported" } },
  { text: "Report: the traceback points at app.py line 1. No files changed." },
  { text: "Done." });
if (process.env.MOCK_SCRIPT === "stepdown") script.splice(4, 1,
  { tool: "edit", args: { path: "app3.py", oldText: "a", newText: "b" } },
  { tool: "edit", args: { path: "app4.py", oldText: "a", newText: "b" } },
  { tool: "edit", args: { path: "app5.py", oldText: "a", newText: "b" } });
let i = 0;
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    if (FAIL_ON && j.model === FAIL_ON && !failedOnce) {
      failedOnce = true;
      appendFileSync(LOG, JSON.stringify({ n: i, model: j.model, injected: 503 }) + "\n");
      res.writeHead(503, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "high demand (injected)" } }));
    }
    const step = script[Math.min(i, script.length - 1)];
    appendFileSync(LOG, JSON.stringify({ n: i, model: j.model, messages: j.messages?.length }) + "\n");
    i++;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const base = { id: "x", object: "chat.completion.chunk", created: 0, model: j.model };
    if (step.tool) {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_${i}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args) } }] }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: step.text }, finish_reason: null }] });
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    send({ ...base, choices: [], usage: { prompt_tokens: 2000 + 300 * i, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 1500 } } });
    res.write("data: [DONE]\n\n");
    res.end();
  });
}).listen(Number(process.env.MOCK_PORT ?? 8765), "127.0.0.1");
