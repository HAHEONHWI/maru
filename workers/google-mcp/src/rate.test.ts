import { describe, expect, it } from "vitest";
import { sha256Hex } from "./crypto.js";
import { MemoryKv } from "./kv.js";
import { allowRate } from "./rate.js";

describe("allowRate", () => {
  it("limits one client per window and fails closed on a bad counter", async () => {
    const clock = { ms: 1_700_000_000_000 };
    const kv = new MemoryKv(() => clock.ms);
    for (let count = 0; count < 10; count += 1) {
      expect(await allowRate(kv, "register", "client-a", 10, clock.ms)).toBe(true);
    }
    expect(await allowRate(kv, "register", "client-a", 10, clock.ms)).toBe(false);
    expect(await allowRate(kv, "register", "client-b", 10, clock.ms)).toBe(true);
    clock.ms += 60_000;
    expect(await allowRate(kv, "register", "client-a", 10, clock.ms)).toBe(true);

    const ipHash = await sha256Hex("client-a");
    const windowId = Math.floor(clock.ms / 60_000);
    await kv.put(`rate:register:${ipHash}:${String(windowId)}`, "nope", 120);
    expect(await allowRate(kv, "register", "client-a", 10, clock.ms)).toBe(false);
  });
});
