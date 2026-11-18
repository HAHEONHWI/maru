import { describe, expect, it } from "vitest";
import { METHODS, pairRequest, pairResponse } from "./methods.js";
import { chain, id, MAX_CHAIN_ENTRIES, timestamp } from "./model.js";
import { object, parse, string } from "./schema.js";

describe("field rules", () => {
  it("accepts ids and refuses ids with spaces, slashes, or a leading dot", () => {
    expect(parse(id, "bot-1.a_b:c").ok).toBe(true);
    for (const bad of ["", "has space", "a/b", ".hidden", "x".repeat(129)]) expect(parse(id, bad).ok).toBe(false);
  });

  it("refuses a timestamp that is not ISO 8601", () => {
    expect(parse(timestamp, "2026-01-02T03:04:05Z").ok).toBe(true);
    expect(parse(timestamp, "yesterday").ok).toBe(false);
  });

  it("caps a fallback chain at one primary and 8 fallbacks", () => {
    const entry = { account: "a", model: "m" };
    expect(parse(chain, Array.from({ length: MAX_CHAIN_ENTRIES }, () => entry)).ok).toBe(true);
    expect(parse(chain, Array.from({ length: MAX_CHAIN_ENTRIES + 1 }, () => entry)).ok).toBe(false);
  });

  it("treats inherited property names as unknown fields", () => {
    const schema = object({ a: string() }, { b: string() });
    const result = parse(schema, JSON.parse('{"a":"x","__proto__":{"b":"y"},"constructor":"z"}'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map((issue) => issue.path).sort()).toEqual(["__proto__", "constructor"]);
    }
  });

  it("reports a missing required field by path", () => {
    expect(parse(METHODS["conversation.send"].params, { conversation: "c", text: "hi" })).toEqual({
      ok: false,
      issues: [{ path: "id", message: "is required" }],
    });
  });

  it("refuses an api-key account with an engine, and a subscription with a key", () => {
    const add = METHODS["account.add"].params;
    expect(parse(add, { kind: "api-key", id: "a", label: "A", provider: "openai", apiKey: "k", engine: "codex" }).ok).toBe(false);
    expect(parse(add, { kind: "subscription", id: "a", label: "A", engine: "codex", apiKey: "k" }).ok).toBe(false);
    expect(parse(add, { kind: "oauth", id: "a", label: "A" })).toEqual({
      ok: false,
      issues: [{ path: "kind", message: "must be one of api-key, subscription" }],
    });
  });
});

describe("POST /pair", () => {
  it("accepts a code, a base64url public key, and a name", () => {
    expect(parse(pairRequest, { code: "ABC-123", publicKey: "MCowBQYDK2VwAyEA", name: "test-box" }).ok).toBe(true);
    expect(parse(pairResponse, { device: "dev-1" }).ok).toBe(true);
  });

  it("refuses a padded key, a short code, and an unknown field", () => {
    expect(parse(pairRequest, { code: "ABC-123", publicKey: "abc=", name: "n" }).ok).toBe(false);
    expect(parse(pairRequest, { code: "1", publicKey: "abc", name: "n" }).ok).toBe(false);
    expect(parse(pairRequest, { code: "ABC-123", publicKey: "abc", name: "n", secret: "x" }).ok).toBe(false);
    expect(parse(pairResponse, { device: "dev-1", token: "x" }).ok).toBe(false);
  });
});
