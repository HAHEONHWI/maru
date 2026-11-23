import type { UsageWindow } from "@chaeyn/maru-protocol";
import { clampPercent, resetFromEpochSeconds } from "../usage.js";
import { field, text } from "./jsonrpc.js";

/** Where the Claude adapter puts the Agent SDK's `rate_limit_info` on a `usage_update` (spec 0034). */
export const CLAUDE_RATE_LIMIT_META = "_claude/rateLimit";

const WINDOWS: Readonly<Record<string, { readonly id: string; readonly label: string }>> = {
  five_hour: { id: "five-hour", label: "5-hour limit" },
  seven_day: { id: "seven-day", label: "Weekly limit" },
  seven_day_opus: { id: "seven-day-opus", label: "Weekly Opus limit" },
  seven_day_sonnet: { id: "seven-day-sonnet", label: "Weekly Sonnet limit" },
};

/**
 * One window from the `rate_limit_info` Claude Code reports. `utilization` is a
 * fraction of the window and `resetsAt` is in Unix seconds. An event that names
 * no plan window, or gives no figure while the window still allows requests,
 * says nothing Maru can show.
 */
export function claudeUsageFromRateLimit(info: unknown, now: Date): UsageWindow[] {
  const type = text(field(info, "rateLimitType"));
  const known = type === undefined || !Object.hasOwn(WINDOWS, type) ? undefined : WINDOWS[type];
  if (known === undefined) return [];
  const rejected = text(field(info, "status")) === "rejected";
  const utilization = field(info, "utilization");
  const reported = typeof utilization === "number" && Number.isFinite(utilization) && utilization >= 0 ? utilization : null;
  if (reported === null && !rejected) return [];
  const reset = field(info, "resetsAt");
  return [
    {
      id: known.id,
      label: known.label,
      usedPercent: rejected ? 100 : clampPercent((reported ?? 0) * 100),
      resetsAt: typeof reset === "number" ? resetFromEpochSeconds(reset, now) : null,
    },
  ];
}
