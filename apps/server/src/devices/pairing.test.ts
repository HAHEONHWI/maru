import { describe, expect, it } from "vitest";
import { displayCode, PAIRING_CODE_TTL_MS, PairingCodes } from "./pairing.js";

describe("pairing codes", () => {
  it("redeems a code once, typed with or without the dash and in any case", () => {
    const codes = new PairingCodes();
    const pending = codes.issue("Test laptop", "client", "key-1");
    const typed = displayCode(pending.code).toLowerCase();
    expect(codes.redeem(typed)).toMatchObject({ name: "Test laptop", kind: "client" });
    expect(codes.redeem(typed)).toBeNull();
  });

  it("expires after ten minutes", () => {
    let now = 0;
    const codes = new PairingCodes(() => now);
    const pending = codes.issue("Test laptop", "joined", "key-1");
    now = PAIRING_CODE_TTL_MS - 1;
    const second = codes.issue("Other", "client", "key-2");
    now = PAIRING_CODE_TTL_MS;
    expect(codes.redeem(pending.code)).toBeNull();
    expect(codes.redeem(second.code)).not.toBeNull();
  });

  it("returns the same code for a resent request", () => {
    const codes = new PairingCodes();
    expect(codes.issue("Test laptop", "client", "key-1")).toBe(codes.issue("Test laptop", "client", "key-1"));
    expect(codes.issue("Test laptop", "client", "key-2").code).not.toBe(codes.issue("Test laptop", "client", "key-1").code);
  });
});
