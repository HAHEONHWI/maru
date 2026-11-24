import { describe, expect, it } from "vitest";
import { formatUsage, parseUsageCommand } from "./usage.js";

const AT = "2026-03-10T09:00:00.000Z";

describe("parseUsageCommand", () => {
  it("reads --refresh and refuses anything else", () => {
    expect(parseUsageCommand([])).toEqual({ command: "usage", refresh: false });
    expect(parseUsageCommand(["--refresh"])).toEqual({ command: "usage", refresh: true });
    expect(() => parseUsageCommand(["--all"])).toThrow("usage: maru usage [--refresh]");
  });
});

describe("formatUsage", () => {
  it("prints one line per limit and one unknown line for an agent without figures", () => {
    const text = formatUsage({
      agents: [
        {
          agent: "claude",
          device: "Test box",
          plan: null,
          limits: [
            { name: "All models", usedPercent: 46.4, resetsAt: "2026-03-10T10:39:00.000Z", window: 300 },
            { name: "Fable", usedPercent: 96, resetsAt: null, window: 10_080 },
          ],
          unknown: null,
          checkedAt: AT,
        },
        { agent: "codex", device: "Test box", plan: "Free", limits: [{ name: "Codex", usedPercent: 42, resetsAt: null, window: 43_200 }], unknown: null, checkedAt: AT },
        { agent: "cursor", device: "Test box", plan: "Ultra", limits: [], unknown: "Cursor CLI reports no usage", checkedAt: AT },
      ],
      checkedAt: AT,
    });
    expect(text).toBe(
      [
        "claude  All models  5-hour  46%  resets 2026-03-10T10:39:00.000Z",
        "claude  Fable  weekly  96%",
        "codex  Free  Codex  30-day  42%",
        "cursor  Ultra  unknown  Cursor CLI reports no usage",
        `checked ${AT}`,
        "",
      ].join("\n"),
    );
  });
});
