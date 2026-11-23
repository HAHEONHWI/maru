import { describe, expect, it } from "vitest";
import type { ModelEvent } from "../providers/index.js";
import { nextStreamEvent, trackStreamWork } from "./fallback.js";

function silent(): AsyncIterator<ModelEvent> {
  return { next: () => new Promise<IteratorResult<ModelEvent>>(() => undefined) };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("trackStreamWork", () => {
  it("asks for the whole idle time while work is under way, and the rest of it after the work ended", async () => {
    let clock = 1000;
    const work = trackStreamWork(() => clock);
    expect(work.remaining(120)).toBe(0);
    let release: () => void = () => undefined;
    const running = work.run(() => new Promise<void>((resolve) => (release = resolve)));
    clock = 5000;
    expect(work.remaining(120)).toBe(120);
    release();
    await running;
    clock = 5030;
    expect(work.remaining(120)).toBe(90);
    clock = 5200;
    expect(work.remaining(120)).toBe(0);
  });

  it("counts the end of failed work too", async () => {
    let clock = 0;
    const work = trackStreamWork(() => clock);
    await expect(work.run(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    clock = 10;
    expect(work.remaining(50)).toBe(40);
  });
});

describe("nextStreamEvent with work", () => {
  it("does not call a silent stream idle while a tool call is under way", async () => {
    const work = trackStreamWork();
    const attempt = new AbortController();
    let release: () => void = () => undefined;
    const tool = work.run(() => new Promise<void>((resolve) => (release = resolve)));
    let settled: string | null = null;
    const read = nextStreamEvent(silent(), new AbortController().signal, attempt, 30, work).then((result) => {
      settled = result.kind;
      return result;
    });
    await pause(120);
    expect(settled).toBeNull();
    expect(attempt.signal.aborted).toBe(false);
    release();
    await tool;
    const result = await read;
    expect(result.kind).toBe("idle");
    expect(attempt.signal.aborted).toBe(true);
  });

  it("still calls a stream idle when no work is under way", async () => {
    const attempt = new AbortController();
    const result = await nextStreamEvent(silent(), new AbortController().signal, attempt, 20, trackStreamWork());
    expect(result.kind).toBe("idle");
    expect(attempt.signal.aborted).toBe(true);
  });
});
