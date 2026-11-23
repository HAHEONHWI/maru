import { describe, expect, it } from "vitest";
import { UsageError } from "../daemon/errors.js";
import { parseAccountArgs } from "./account.js";

describe("maru account add", () => {
  it("reads an API-key account", () => {
    expect(parseAccountArgs(["add", "acct-key", "--provider", "anthropic", "--label", "Work"])).toEqual({
      action: "add",
      id: "acct-key",
      provider: "anthropic",
      label: "Work",
    });
  });

  it("reads a Claude subscription with --engine and no key", () => {
    expect(parseAccountArgs(["add", "acct-plan", "--engine", "claude", "--label", "Plan"])).toEqual({
      action: "add-subscription",
      id: "acct-plan",
      engine: "claude",
      label: "Plan",
    });
  });

  it("refuses --engine with a provider, a base URL, an unknown engine, or no label", () => {
    const bad = [
      ["add", "acct-plan", "--engine", "claude", "--label", "Plan", "--provider", "anthropic"],
      ["add", "acct-plan", "--engine", "claude", "--label", "Plan", "--base-url", "https://example.com/v1"],
      ["add", "acct-plan", "--engine", "cursor", "--label", "Plan"],
      ["add", "acct-plan", "--engine", "claude"],
    ];
    for (const argv of bad) expect(() => parseAccountArgs(argv)).toThrow(UsageError);
  });
});
