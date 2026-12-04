import { describe, expect, it } from "vitest";
import { STALL_MS, quietFor, type Quiet } from "./stall.js";

describe("quietFor", () => {
  it("is quiet only after the same mark outlasts the limit", () => {
    const marks = new Map<string, Quiet>();
    expect(quietFor(marks, "wrk-1", "a", 0)).toBe(false);
    expect(quietFor(marks, "wrk-1", "a", STALL_MS - 1)).toBe(false);
    expect(quietFor(marks, "wrk-1", "a", STALL_MS)).toBe(true);
  });

  it("starts over when the mark moves and keeps workers apart", () => {
    const marks = new Map<string, Quiet>();
    quietFor(marks, "wrk-1", "a", 0);
    quietFor(marks, "wrk-2", "a", 0);
    expect(quietFor(marks, "wrk-1", "b", STALL_MS)).toBe(false);
    expect(quietFor(marks, "wrk-1", "b", STALL_MS + 1000)).toBe(false);
    expect(quietFor(marks, "wrk-2", "a", STALL_MS)).toBe(true);
  });
});
