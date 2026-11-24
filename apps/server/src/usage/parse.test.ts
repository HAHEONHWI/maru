import { describe, expect, it } from "vitest";
import {
  claudeReset,
  grokFailure,
  parseAntigravityQuota,
  parseClaudeControl,
  parseClaudeUsage,
  parseCodexRateLimits,
  parseCursorPeriod,
  parseCursorPlan,
  parseGrokBilling,
  parseGrokUsage,
} from "./parse.js";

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

  it("reads a month, day, and minutes in UTC", () => {
    expect(claudeReset("Nov 24, 10:09am (UTC)", new Date("2026-11-24T00:00:00.000Z"))).toBe("2026-11-24T10:09:00.000Z");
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

  it("fills a paid plan's missing durations with 5 hours and a week", () => {
    const result = { rateLimits: { planType: "plus", primary: { usedPercent: 12, resetsAt: seconds }, secondary: { usedPercent: 4 } } };
    expect(parseCodexRateLimits(result, NOW).limits).toEqual([
      { name: "Codex", usedPercent: 12, resetsAt: "2026-03-20T00:00:00.000Z", window: 300 },
      { name: "Codex", usedPercent: 4, resetsAt: null, window: 10_080 },
    ]);
  });

  it("fills a free plan's missing primary duration with a month", () => {
    const result = { rateLimits: { planType: "free", primary: { usedPercent: 80, resetsAt: null } } };
    expect(parseCodexRateLimits(result, NOW)).toEqual({
      plan: "Free",
      limits: [{ name: "Codex", usedPercent: 80, resetsAt: null, window: 43_200 }],
    });
  });

  it("prefers the codex bucket over the legacy snapshot", () => {
    const result = {
      rateLimits: { planType: "plus", primary: { usedPercent: 1, windowDurationMins: 300 } },
      rateLimitsByLimitId: { codex: { planType: "pro", primary: { usedPercent: 9, windowDurationMins: 300 } } },
    };
    expect(parseCodexRateLimits(result, NOW)).toMatchObject({ plan: "Pro", limits: [{ usedPercent: 9 }] });
  });

  it("ignores a snapshot that names some other limit", () => {
    const result = { rateLimits: { limitId: "other", planType: "plus", primary: { usedPercent: 9, windowDurationMins: 300 } } };
    expect(parseCodexRateLimits(result, NOW)).toEqual({ plan: "Plus", limits: [] });
  });
});

describe("parseClaudeControl", () => {
  it("reads the session, the week, and a scoped week", () => {
    const result = {
      subscription_type: "team",
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 64, resets_at: "2026-11-24T15:20:00.063105+00:00" },
        seven_day: { utilization: 8, resets_at: "2026-12-01T09:00:00+00:00" },
        model_scoped: [{ display_name: "Fable", utilization: 5, resets_at: "2026-12-01T09:00:00+00:00" }],
      },
    };
    expect(parseClaudeControl(result)).toEqual({
      answered: true,
      plan: "Team",
      limits: [
        { name: "All models", usedPercent: 64, resetsAt: "2026-11-24T15:20:00.063Z", window: 300 },
        { name: "All models", usedPercent: 8, resetsAt: "2026-12-01T09:00:00.000Z", window: 10_080 },
        { name: "Fable", usedPercent: 5, resetsAt: "2026-12-01T09:00:00.000Z", window: 10_080 },
      ],
    });
  });

  it("treats an unavailable report as an answer with no limits", () => {
    expect(parseClaudeControl({ rate_limits_available: false, rate_limits: null })).toEqual({
      answered: true,
      plan: null,
      limits: [],
    });
  });

  it("does not treat a malformed body as an answer", () => {
    expect(parseClaudeControl("nope").answered).toBe(false);
  });
});

describe("parseCursorPeriod", () => {
  it("reads each percent and the billing cycle", () => {
    const start = Date.parse("2026-11-24T00:00:00.000Z");
    const end = Date.parse("2026-12-01T00:00:00.000Z");
    const result = {
      billingCycleStart: String(start),
      billingCycleEnd: String(end),
      planUsage: { totalPercentUsed: 34.9, autoPercentUsed: 10, apiPercentUsed: 2 },
    };
    expect(parseCursorPeriod(result)).toEqual([
      { name: "Overall", usedPercent: 34.9, resetsAt: "2026-12-01T00:00:00.000Z", window: 10_080 },
      { name: "Cursor Models", usedPercent: 10, resetsAt: "2026-12-01T00:00:00.000Z", window: 10_080 },
      { name: "Other Models", usedPercent: 2, resetsAt: "2026-12-01T00:00:00.000Z", window: 10_080 },
    ]);
  });

  it("returns nothing when no percent is present", () => {
    expect(parseCursorPeriod({ planUsage: {} })).toEqual([]);
  });
});

describe("parseGrokBilling", () => {
  it("reads the credit percent and the weekly period", () => {
    const result = {
      config: {
        creditUsagePercent: 34,
        currentPeriod: { type: "USAGE_PERIOD_TYPE_WEEKLY", start: "2026-11-24T02:46:21.961+00:00", end: "2026-12-01T02:46:21.961+00:00" },
      },
    };
    expect(parseGrokBilling(result)).toEqual({
      plan: null,
      unknown: null,
      limits: [{ name: "Weekly", usedPercent: 34, resetsAt: "2026-12-01T02:46:21.961Z", window: 10_080 }],
    });
  });

  it("treats a missing percent on a full period as zero", () => {
    const result = {
      config: { currentPeriod: { type: "USAGE_PERIOD_TYPE_MONTHLY", start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" } },
    };
    expect(parseGrokBilling(result).limits).toEqual([
      { name: "Monthly", usedPercent: 0, resetsAt: "2026-12-01T00:00:00.000Z", window: 30 * 1_440 },
    ]);
  });

  it("does not invent a percent without a period", () => {
    expect(parseGrokBilling({ config: {} }).unknown).toBe("No usage reported");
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

describe("parseGrokUsage", () => {
  it("names a team-managed plan and reports no figure", () => {
    expect(parseGrokUsage("Usage limits are managed by your team.\n")).toEqual({
      plan: null,
      limits: [],
      unknown: "Usage limits are managed by your team",
    });
  });

  it("does not guess a figure from other output", () => {
    expect(parseGrokUsage('{"plan":"team"}\n').unknown).toBe("No usage reported");
    expect(parseGrokUsage("").limits).toEqual([]);
  });
});

describe("grokFailure", () => {
  it("names the routes that cannot show a plan", () => {
    expect(grokFailure("can't show your plan's usage here yet")).toBe("Grok cannot report usage here");
    expect(grokFailure("this daemon can't report usage yet")).toBe("Grok cannot report usage here");
    expect(grokFailure("You are not signed in")).toBe("Not signed in");
    expect(grokFailure("failed")).toBeNull();
  });
});
