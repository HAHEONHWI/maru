import { describe, expect, it } from "vitest";
import { claudeReset, parseAntigravityQuota, parseClaudeUsage, parseCodexRateLimits, parseCursorPlan } from "./parse.js";

const NOW = new Date("2026-03-10T09:00:00.000Z");

describe("parseClaudeUsage", () => {
  it("reads each current limit with its reset in the named time zone", () => {
    const output = [
      "You are currently using your subscription to power your Claude Code usage",
      "",
      "Current session: 46% used · resets Mar 10, 7:39pm (Asia/Seoul)",
      "Current week (all models): 55% used · resets Mar 12, 12:59am (Asia/Seoul)",
      "Current week (Fable): 96% used · resets Mar 12, 12:59am (Asia/Seoul)",
      "",
      "Last 24h · 100 requests · 4 sessions",
      "  90%  Start fresh when you switch tasks",
    ].join("\n");
    expect(parseClaudeUsage(output, NOW)).toEqual([
      { name: "All models", usedPercent: 46, resetsAt: "2026-03-10T10:39:00.000Z", window: 300 },
      { name: "All models", usedPercent: 55, resetsAt: "2026-03-11T15:59:00.000Z", window: 10_080 },
      { name: "Fable", usedPercent: 96, resetsAt: "2026-03-11T15:59:00.000Z", window: 10_080 },
    ]);
  });

  it("keeps a limit whose reset it cannot read, without a reset", () => {
    expect(parseClaudeUsage("Current session: 3% used · resets soon", NOW)).toEqual([
      { name: "All models", usedPercent: 3, resetsAt: null, window: 300 },
    ]);
  });

  it("returns nothing for output with no usage lines", () => {
    expect(parseClaudeUsage("Please sign in.", NOW)).toEqual([]);
  });
});

describe("claudeReset", () => {
  it("reads a time with no date as today, in the zone", () => {
    expect(claudeReset("11pm (UTC)", NOW)).toBe("2026-03-10T23:00:00.000Z");
  });

  it("moves a date that already passed into next year", () => {
    expect(claudeReset("Jan 2, 9am (UTC)", NOW)).toBe("2027-01-02T09:00:00.000Z");
  });

  it("follows daylight saving time", () => {
    expect(claudeReset("Jul 1, 9am (America/New_York)", NOW)).toBe("2026-07-01T13:00:00.000Z");
    expect(claudeReset("Dec 1, 9am (America/New_York)", NOW)).toBe("2026-12-01T14:00:00.000Z");
  });

  it("refuses an unknown time zone", () => {
    expect(claudeReset("Mar 11, 9am (Not/AZone)", NOW)).toBeNull();
  });
});

describe("parseAntigravityQuota", () => {
  it("turns what remains per family and window into what is used", () => {
    const output = [
      "Gemini Models\tWeekly Limit Remaining\t99%\t2026-03-16T06:52:52Z",
      "Gemini Models\tFive Hour Limit Remaining\t87%\t2026-03-10T11:52:52Z",
      "Claude and GPT models\tWeekly Limit Remaining\t13%\t2026-03-11T10:53:59Z",
      "",
    ].join("\n");
    expect(parseAntigravityQuota(output)).toEqual([
      { name: "Gemini", usedPercent: 1, resetsAt: "2026-03-16T06:52:52.000Z", window: 10_080 },
      { name: "Gemini", usedPercent: 13, resetsAt: "2026-03-10T11:52:52.000Z", window: 300 },
      { name: "Claude and GPT", usedPercent: 87, resetsAt: "2026-03-11T10:53:59.000Z", window: 10_080 },
    ]);
  });

  it("skips lines that are not quota rows", () => {
    expect(parseAntigravityQuota("No quota for an API key\nGemini Models\tWeekly\t5%")).toEqual([]);
  });
});

describe("parseCodexRateLimits", () => {
  const seconds = Date.parse("2026-03-20T00:00:00.000Z") / 1000;

  it("reads both windows and the plan", () => {
    const result = {
      rateLimits: {
        limitId: "codex",
        limitName: null,
        primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: seconds },
        secondary: { usedPercent: 7, windowDurationMins: 10_080, resetsAt: null },
        planType: "plus",
      },
    };
    expect(parseCodexRateLimits(result, NOW)).toEqual({
      plan: "Plus",
      limits: [
        { name: "Codex", usedPercent: 42, resetsAt: "2026-03-20T00:00:00.000Z", window: 300 },
        { name: "Codex", usedPercent: 7, resetsAt: null, window: 10_080 },
      ],
    });
  });

  it("reads nothing from a result without rate limits", () => {
    expect(parseCodexRateLimits({ error: "signed out" }, NOW)).toEqual({ plan: null, limits: [] });
  });
});

describe("parseCursorPlan", () => {
  it("reads the plan tier", () => {
    expect(parseCursorPlan(JSON.stringify({ cliVersion: "1", subscriptionTier: "Ultra" }))).toBe("Ultra");
  });

  it("returns null for output that is not JSON", () => {
    expect(parseCursorPlan("Not signed in")).toBeNull();
  });
});
