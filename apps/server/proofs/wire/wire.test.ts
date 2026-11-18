import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { requestBody } from "./providers.ts";
import { parseSse } from "./sse.ts";
import { errorSignal, reduce, type ErrorSignal, type FailureCase, type Turn, type Wire } from "./wires.ts";

const fixtures = path.join(import.meta.dirname, "fixtures");
const read = (name: string): string => readFileSync(path.join(fixtures, name), "utf8");
const turnOf = (wire: Wire, name: string): Turn => reduce[wire](parseSse(read(`${wire}/${name}.sse`)));

const weather = { name: "get_weather", arguments: { city: "Testville" } };

describe.each([
  ["messages", "anthropic", "toolu_01synthetic000000000001"],
  ["responses", "openai", "call_synthetic0000000001"],
  ["chat-completions", "openai", "call_synthetic0000000002"],
  ["chat-completions", "openrouter", "call_synthetic0000000005"],
  ["chat-completions", "xai", "call_synthetic0000000003"],
  ["chat-completions", "google", "call_synthetic0000000004"],
] as const)("%s from %s: one streamed turn with a tool call", (wire, provider, callId) => {
  it("ends as a tool turn with the text and one complete call", () => {
    const turn = turnOf(wire, `${provider}-tool-turn`);
    expect(turn.stop).toBe("tool_use");
    expect(turn.text).toBe("Checking.");
    expect(turn.toolCalls).toHaveLength(1);
    const [call] = turn.toolCalls;
    expect({ id: call?.id, name: call?.name, arguments: JSON.parse(call?.arguments ?? "") as unknown }).toEqual({
      id: callId,
      ...weather,
    });
    expect(turn.usage?.input).toBeGreaterThan(0);
    expect(turn.error).toBeUndefined();
  });
});

describe("the follow-up request carries the tool result", () => {
  it.each(["messages", "responses", "chat-completions"] as const)("%s references the call id it answers", (wire) => {
    const provider = { messages: "anthropic", responses: "openai", "chat-completions": "openai" }[wire];
    const turn = turnOf(wire, `${provider}-tool-turn`);
    const [call] = turn.toolCalls;
    if (!call) throw new Error("fixture has no tool call");
    const body = JSON.stringify(requestBody(wire, "test-model", { text: turn.text, call, output: turn.output }));
    expect(body.split(call.id).length - 1).toBe(2);
    expect(turnOf(wire, `${provider}-final-turn`)).toMatchObject({ stop: "end", text: "Testville is clear and 21°C." });
  });

  it("echoes the extra fields Gemini puts on a tool call", () => {
    const [call] = turnOf("chat-completions", "google-tool-turn").toolCalls;
    if (!call) throw new Error("fixture has no tool call");
    const body = requestBody("chat-completions", "test-model", { text: "", call });
    expect(JSON.stringify(body)).toContain('"thought_signature":"c3ludGhldGljLXNpZ25hdHVyZQ=="');
  });
});

describe("stream endings other than a tool call", () => {
  it.each([
    ["messages", "anthropic-refusal", { stop: "refusal", rawStop: "refusal" }],
    ["messages", "anthropic-context-window", { stop: "context_window", rawStop: "model_context_window_exceeded" }],
    ["messages", "anthropic-overloaded-midstream", { stop: "error", error: { type: "overloaded_error", message: "Overloaded" } }],
    ["responses", "openai-refusal", { stop: "refusal", refusal: "I can't help with that.", text: "" }],
    ["responses", "openai-incomplete", { stop: "max_tokens", rawStop: "max_output_tokens" }],
    ["responses", "openai-failed-midstream", { stop: "error", error: { type: "server_error" } }],
    ["chat-completions", "openai-refusal", { stop: "refusal", refusal: "I can't help with that." }],
    ["chat-completions", "openrouter-error-midstream", { stop: "error", error: { type: "rate_limit_exceeded" } }],
    ["chat-completions", "openai-cut-stream", { stop: undefined, text: "Check" }],
  ] as const)("%s %s", (wire, name, expected) => {
    expect(turnOf(wire, name)).toMatchObject(expected);
  });
});

type ErrorFixture = {
  provider: string;
  wire: Wire;
  case: FailureCase;
  evidence: "documented" | "community" | "assumed";
  source: string;
  status: number;
  headers: Record<string, string>;
  body: unknown;
  signal: Partial<ErrorSignal>;
};

const errors = JSON.parse(read("errors.json")) as ErrorFixture[];

describe("recorded error shapes", () => {
  it.each(errors.map((fixture) => [`${fixture.provider} ${fixture.case} ${String(fixture.status)}`, fixture] as const))(
    "%s gives the signal classify reads",
    (_name, fixture) => {
      expect(errorSignal(fixture.status, fixture.headers, fixture.body)).toMatchObject({
        status: fixture.status,
        ...fixture.signal,
      });
      expect(fixture.source).toMatch(/^https:\/\//);
    },
  );

  it.each(["anthropic", "openai", "google", "openrouter"])(
    "%s has a shape for every HTTP failure classify must tell apart",
    (provider) => {
      const cases = new Set(errors.filter((fixture) => fixture.provider === provider).map((fixture) => fixture.case));
      for (const required of ["rate_limit", "overload", "auth", "quota", "context_too_long", "model_not_found"]) {
        expect(cases, `${provider} ${required}`).toContain(required);
      }
    },
  );
});

describe("fixtures hold no real ids or keys", () => {
  const files = readdirSync(fixtures, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.(sse|json)$/.test(name))
    .map((name) => [name, read(name)] as const);

  it.each(files)("%s", (_name, text) => {
    expect(text).not.toMatch(/sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|xai-[A-Za-z0-9]{20,}/);
    const ids = text.match(/\b(?:msg|toolu|req|resp|fc|call|chatcmpl|gen)[_-][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*/g) ?? [];
    for (const id of ids) expect(id, "every provider id in a fixture is marked synthetic").toMatch(/synthetic/);
  });
});
