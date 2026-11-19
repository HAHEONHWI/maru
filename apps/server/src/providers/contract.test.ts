import { describe, expect, it } from "vitest";
import { DEFAULT_BASE_URL, messagesProvider, responsesProvider } from "./index.js";
import type { ProviderAccount } from "./types.js";

/**
 * A real provider call. The suite does nothing unless `MARU_PROVIDER_CONTRACT=1`.
 * It never prints the key. Do not set the variable in CI.
 */
const enabled = process.env.MARU_PROVIDER_CONTRACT === "1";

function account(provider: "anthropic" | "openai", apiKey: string): ProviderAccount {
  return {
    id: "contract",
    provider,
    wire: provider === "anthropic" ? "messages" : "responses",
    baseUrl: DEFAULT_BASE_URL[provider],
    apiKey,
  };
}

describe.skipIf(!enabled)("provider contract", () => {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  it("has a key for at least one provider", () => {
    expect(anthropicKey !== undefined || openaiKey !== undefined).toBe(true);
  });

  it.skipIf(anthropicKey === undefined)("anthropic lists models and streams a short reply", async () => {
    const key = anthropicKey ?? "";
    const loaded = account("anthropic", key);
    const models = (await messagesProvider.models(loaded)).models;
    expect(models.length).toBeGreaterThan(0);
    const model = process.env.MARU_WIRE_MODEL_ANTHROPIC ?? models[0]?.id ?? "claude-haiku-4-5";
    const events = [];
    for await (const event of messagesProvider.stream(
      { model, messages: [{ role: "user", text: "Reply with the single word ok." }], maxTokens: 16, signal: AbortSignal.timeout(20_000) },
      loaded,
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.type === "done")).toBe(true);
    expect(JSON.stringify(events).includes(key)).toBe(false);
    expect(JSON.stringify(models).includes(key)).toBe(false);
  });

  it.skipIf(openaiKey === undefined)("openai lists models and streams a short reply", async () => {
    const key = openaiKey ?? "";
    const loaded = account("openai", key);
    const models = (await responsesProvider.models(loaded)).models;
    expect(models.length).toBeGreaterThan(0);
    const model = process.env.MARU_WIRE_MODEL_OPENAI ?? "gpt-5-mini";
    const events = [];
    for await (const event of responsesProvider.stream(
      { model, messages: [{ role: "user", text: "Reply with the single word ok." }], maxTokens: 16, signal: AbortSignal.timeout(20_000) },
      loaded,
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.type === "done")).toBe(true);
    expect(JSON.stringify(events).includes(key)).toBe(false);
  });
});
