import { describe, expect, it } from "vitest";
import { formatTypesafe, parseTypesafeArgs } from "./typesafe.js";

describe("maru typesafe", () => {
  it("parses each action and never takes a key as an argument", () => {
    expect(parseTypesafeArgs(["status"])).toEqual({ action: "status" });
    expect(parseTypesafeArgs(["set"])).toEqual({ action: "set" });
    expect(parseTypesafeArgs(["test"])).toEqual({ action: "test" });
    expect(parseTypesafeArgs(["rm"])).toEqual({ action: "rm" });
    expect(() => parseTypesafeArgs(["set", "test-key"])).toThrow(/reads the key from the terminal/);
    expect(() => parseTypesafeArgs(["show"])).toThrow(/usage: maru typesafe/);
  });

  it("prints the key state without the key", () => {
    expect(formatTypesafe({ status: "none" })).toMatch(/no TypeSafe key/);
    expect(formatTypesafe({ status: "set", last4: "a1b2", checkedAt: "2026-12-07T01:00:00.000Z" })).toBe(
      "TypeSafe key set (key ••••a1b2), last worked 2026-12-07T01:00:00.000Z; team posts route with Jev\n",
    );
    expect(formatTypesafe({ status: "invalid" })).toMatch(/^TypeSafe refused the key;/);
  });
});
