import { afterEach, describe, expect, it } from "vitest";
import { removeTempDirs } from "../../db/temp-database.test-util.js";
import { RECALL_CHARS } from "../recall.js";
import { CASES } from "./cases.js";
import { report, runCase, totals, type CaseResult } from "./run.js";

afterEach(() => {
  removeTempDirs();
});

describe("memory recall test set", () => {
  it("recalls more than the old loading within the old memory cap", async () => {
    const results: CaseResult[] = [];
    for (const item of CASES) results.push(await runCase(item));
    process.stdout.write(`\n${report(results)}\n`);
    const before = totals(results, "before");
    const after = totals(results, "after");
    const answerable = results.filter((result) => result.answerable);
    expect(answerable.filter((result) => result.after.inContext).length).toBeGreaterThanOrEqual(answerable.length - 1);
    expect(answerable.filter((result) => result.after.found).length).toBe(answerable.length);
    expect(after.stale.startsWith("0/")).toBe(true);
    expect(after.wrongNote.startsWith("0/")).toBe(true);
    expect(after.maxChars).toBeLessThanOrEqual(before.maxChars);
    for (const result of results) {
      if (!result.after.note) expect(result.after.memoryChars, result.id).toBeLessThanOrEqual(result.before.memoryChars);
      expect(result.after.memoryChars - result.before.memoryChars, result.id).toBeLessThanOrEqual(RECALL_CHARS);
    }
    for (const result of answerable) {
      if (result.before.inContext) expect(result.after.inContext, result.id).toBe(true);
      if (result.before.found) expect(result.after.found, result.id).toBe(true);
    }
  });
});
