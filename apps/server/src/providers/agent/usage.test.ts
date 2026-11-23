import { describe, expect, it } from "vitest";
import { parse, usageWindow, type UsageWindow } from "@chaeyn/maru-protocol";
import { claudeUsageFromRateLimit } from "./usage.js";

const NOW = new Date("2026-01-02T03:04:05.000Z");
const IN_AN_HOUR = Math.floor(NOW.getTime() / 1000) + 3600;
const IN_AN_HOUR_ISO = new Date(IN_AN_HOUR * 1000).toISOString();

describe("Claude Code rate limit info", () => {
  const cases: readonly { name: string; info: unknown; windows: UsageWindow[] }[] = [
    {
      name: "a warning on the 5-hour window",
      info: { status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.9, resetsAt: IN_AN_HOUR },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 90, resetsAt: IN_AN_HOUR_ISO }],
    },
    {
      name: "the weekly window",
      info: { status: "allowed", rateLimitType: "seven_day", utilization: 0.25 },
      windows: [{ id: "seven-day", label: "Weekly limit", usedPercent: 25, resetsAt: null }],
    },
    {
      name: "the weekly Opus window",
      info: { status: "allowed", rateLimitType: "seven_day_opus", utilization: 0 },
      windows: [{ id: "seven-day-opus", label: "Weekly Opus limit", usedPercent: 0, resetsAt: null }],
    },
    {
      name: "the weekly Sonnet window",
      info: { status: "allowed_warning", rateLimitType: "seven_day_sonnet", utilization: 0.755, resetsAt: IN_AN_HOUR },
      windows: [{ id: "seven-day-sonnet", label: "Weekly Sonnet limit", usedPercent: 75.5, resetsAt: IN_AN_HOUR_ISO }],
    },
    {
      name: "a rejected window with no figure",
      info: { status: "rejected", rateLimitType: "five_hour", resetsAt: IN_AN_HOUR },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 100, resetsAt: IN_AN_HOUR_ISO }],
    },
    {
      name: "a rejected window with a lower figure",
      info: { status: "rejected", rateLimitType: "seven_day", utilization: 0.97 },
      windows: [{ id: "seven-day", label: "Weekly limit", usedPercent: 100, resetsAt: null }],
    },
    { name: "an allowed window with no figure", info: { status: "allowed", rateLimitType: "five_hour", resetsAt: IN_AN_HOUR }, windows: [] },
    { name: "no window type", info: { status: "allowed_warning", utilization: 0.9, resetsAt: IN_AN_HOUR }, windows: [] },
    { name: "extra usage", info: { status: "allowed", rateLimitType: "overage", utilization: 0.4 }, windows: [] },
    { name: "a window type from a later release", info: { status: "allowed", rateLimitType: "thirty_day", utilization: 0.4 }, windows: [] },
    { name: "a property name that is not a window", info: { status: "allowed", rateLimitType: "constructor", utilization: 0.4 }, windows: [] },
    {
      name: "a figure over the whole window",
      info: { status: "allowed_warning", rateLimitType: "five_hour", utilization: 1.3 },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 100, resetsAt: null }],
    },
    { name: "a negative figure", info: { status: "allowed", rateLimitType: "five_hour", utilization: -0.2 }, windows: [] },
    { name: "a figure that is not a number", info: { status: "allowed", rateLimitType: "five_hour", utilization: "0.5" }, windows: [] },
    { name: "a figure that is not finite", info: { status: "allowed", rateLimitType: "five_hour", utilization: Number.NaN }, windows: [] },
    {
      name: "a reset in the past",
      info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: IN_AN_HOUR - 7200 },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 50, resetsAt: null }],
    },
    {
      name: "a reset that is not a number",
      info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: "soon" },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 50, resetsAt: null }],
    },
    {
      name: "a reset in milliseconds",
      info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: IN_AN_HOUR * 1000 },
      windows: [{ id: "five-hour", label: "5-hour limit", usedPercent: 50, resetsAt: null }],
    },
    { name: "nothing", info: undefined, windows: [] },
    { name: "a string", info: "rate limited", windows: [] },
    { name: "a list", info: [{ rateLimitType: "five_hour", utilization: 0.5 }], windows: [] },
  ];

  it.each(cases)("reads $name", ({ info, windows }) => {
    const read = claudeUsageFromRateLimit(info, NOW);
    expect(read).toEqual(windows);
    for (const window of read) expect(parse(usageWindow, window).ok).toBe(true);
  });
});
