import { describe, expect, it } from "vitest";
import { usageRequestHandlers } from "./device.js";
import type { UsageDeps } from "./read.js";

function deps(installed: boolean, exec: UsageDeps["exec"]): UsageDeps {
  return {
    now: () => new Date("2026-03-10T09:00:00.000Z"),
    locate: () => Promise.resolve(installed ? "/fake/claude" : null),
    exec,
    codexRateLimits: () => Promise.reject(new Error("unused")),
    claudeControl: () => Promise.resolve({ subscription_type: "pro", rate_limits_available: true, rate_limits: { five_hour: { utilization: 21 } } }),
    cursorPeriod: () => Promise.reject(new Error("unused")),
    grokBilling: () => Promise.reject(new Error("unused")),
    antigravityQuota: () => Promise.reject(new Error("unused")),
  };
}

const context = { signal: new AbortController().signal, part: () => undefined };

describe("usage.read on a joined device", () => {
  it("answers with this device's own CLI reading", async () => {
    const handler = usageRequestHandlers({ runEnv: {}, usage: deps(true, () => Promise.reject(new Error("unused"))) })["usage.read"];
    await expect(handler({ agent: "claude" }, context)).resolves.toEqual({
      plan: "Pro",
      limits: [{ name: "All models", usedPercent: 21, resetsAt: null, window: 300 }],
      unknown: null,
    });
  });

  it("says when the agent is not installed here", async () => {
    const handler = usageRequestHandlers({ runEnv: {}, usage: deps(false, () => Promise.reject(new Error("unused"))) })["usage.read"];
    await expect(handler({ agent: "claude" }, context)).resolves.toEqual({ plan: null, limits: [], unknown: "Not installed" });
  });

  it("turns a failed lookup into a short phrase", async () => {
    const usage = { ...deps(true, () => Promise.reject(new Error("unused"))), locate: () => Promise.reject(new Error("lookup failed")) };
    const handler = usageRequestHandlers({ runEnv: {}, usage })["usage.read"];
    await expect(handler({ agent: "claude" }, context)).resolves.toEqual({
      plan: null,
      limits: [],
      unknown: "Couldn't read Claude usage: lookup failed",
    });
  });
});
