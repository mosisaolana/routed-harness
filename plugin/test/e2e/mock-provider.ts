// Test-only provider pointing at mock-server.mjs. Prices copied from Pi's catalog
// entries for gemini-3.5-flash-lite and gemini-3.5-flash, so the arithmetic matches.
export default function (pi: any) {
  const common = { reasoning: false, input: ["text"], contextWindow: 128000, maxTokens: 4096 };
  pi.registerProvider("mock", {
    baseUrl: `http://127.0.0.1:${process.env.MOCK_PORT ?? 8765}/v1`,
    apiKey: "mock-key",
    api: "openai-completions",
    models: [
      { id: "cheap", name: "Mock cheap", cost: { input: 0.3, output: 2.5, cacheRead: 0.03, cacheWrite: 0 }, ...common },
      { id: "strong", name: "Mock strong", cost: { input: 1.5, output: 9, cacheRead: 0.15, cacheWrite: 0 }, ...common },
    ],
  });
}
