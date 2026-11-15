import { describe, expect, it } from "vitest";
import { findSecrets, stringLeaves } from "./secrets.js";

const fake = (...parts: string[]) => parts.join("");

describe("findSecrets", () => {
  it.each([
    ["assigned-credential", fake("password: ", "hunter", "2hunter2")],
    ["bearer-token", fake("Authorization: Bearer ", "abcdefghij", "0123456789")],
    ["github-token", fake("gh", "p_", "a".repeat(36))],
    ["aws-access-key", fake("AKIA", "ABCDEFGHIJKLMNOP")],
    ["url-credential", fake("https://user:", "s3cretpw", "@host.example.test")],
    ["slack-token", fake("xo", "xb-", "123456789012-", "abcdefghijKL")],
    ["cookie-header", fake("Cookie: session=", "abcdef123456")],
  ])("flags %s", (kind, text) => {
    expect(findSecrets(text)).toContain(kind);
  });

  it.each([
    "Token rules: keep replies short.",
    "api_key=$TYPESAFE_API_KEY",
    "password: [omitted]",
    "Incoming webhook (URL/key omitted)",
    "token: <redacted>",
    fake("xo", "xb-your-bot-token"),
    "match apiKey=([A-Za-z0-9_-]+) in the header",
  ])("ignores placeholders and prose: %s", (text) => {
    expect(findSecrets(text)).toEqual([]);
  });
});

describe("stringLeaves", () => {
  it("yields dotted field paths for nested strings", () => {
    expect([...stringLeaves({ bots: [{ name: "A", tags: ["x"] }] })]).toEqual([
      { field: "bots[0].name", value: "A" },
      { field: "bots[0].tags[0]", value: "x" },
    ]);
  });
});
