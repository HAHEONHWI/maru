import { describe, expect, it } from "vitest";
import { createHookLimits, RATE_LIMIT, RATE_WINDOW_MS, SEEN_LIMIT, SEEN_TTL_MS } from "./limits.js";

const START = Date.parse("2026-01-02T03:04:05.000Z");

describe("hook limits", () => {
  it("admits 30 deliveries a minute for each hook and says when to retry", () => {
    const limits = createHookLimits();
    for (let index = 0; index < RATE_LIMIT; index += 1) {
      expect(limits.admit("hook-1", START + index * 1000)).toEqual({ ok: true });
    }
    expect(limits.admit("hook-1", START + 30_000)).toEqual({ ok: false, retryAfterSeconds: 30 });
    expect(limits.admit("hook-2", START + 30_000)).toEqual({ ok: true });
    expect(limits.admit("hook-1", START + RATE_WINDOW_MS - 1)).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(limits.admit("hook-1", START + RATE_WINDOW_MS)).toEqual({ ok: true });
    expect(limits.admit("hook-1", START + RATE_WINDOW_MS)).toEqual({ ok: false, retryAfterSeconds: 1 });
  });

  it("does not count a refused delivery against the window", () => {
    const limits = createHookLimits();
    for (let index = 0; index < RATE_LIMIT; index += 1) limits.admit("hook-1", START);
    for (let index = 0; index < 100; index += 1) expect(limits.admit("hook-1", START + 10).ok).toBe(false);
    expect(limits.admit("hook-1", START + RATE_WINDOW_MS)).toEqual({ ok: true });
  });

  it("remembers a delivery id for ten minutes", () => {
    const limits = createHookLimits();
    expect(limits.seen("hook-1", "delivery-1", START)).toBe(false);
    limits.remember("hook-1", "delivery-1", START);
    expect(limits.seen("hook-1", "delivery-1", START + 1)).toBe(true);
    expect(limits.seen("hook-2", "delivery-1", START + 1)).toBe(false);
    expect(limits.seen("hook-1", "delivery-1", START + SEEN_TTL_MS - 1)).toBe(true);
    expect(limits.seen("hook-1", "delivery-1", START + SEEN_TTL_MS)).toBe(false);
  });

  it("keeps at most 256 delivery ids for a hook", () => {
    const limits = createHookLimits();
    for (let index = 0; index <= SEEN_LIMIT; index += 1) limits.remember("hook-1", `delivery-${String(index)}`, START + index);
    expect(limits.seen("hook-1", "delivery-0", START + 300)).toBe(false);
    expect(limits.seen("hook-1", "delivery-1", START + 300)).toBe(true);
    expect(limits.seen("hook-1", `delivery-${String(SEEN_LIMIT)}`, START + 300)).toBe(true);
  });

  it("forgets a removed hook", () => {
    const limits = createHookLimits();
    for (let index = 0; index < RATE_LIMIT; index += 1) limits.admit("hook-1", START);
    limits.remember("hook-1", "delivery-1", START);
    limits.forget("hook-1");
    expect(limits.admit("hook-1", START)).toEqual({ ok: true });
    expect(limits.seen("hook-1", "delivery-1", START)).toBe(false);
  });
});
