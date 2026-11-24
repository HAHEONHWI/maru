import type { UsageLimit } from "@chaeyn/maru-protocol";
import { clampPercent, resetFromEpochSeconds } from "../providers/usage.js";

const FIVE_HOURS = 300;
const DAY = 1_440;
const WEEK = 10_080;
/** Free and Go plans omit a duration; t3code treats that primary window as 30 days. */
const MONTH = 30 * DAY;
const MAX_WINDOW = 525_600;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** `Current week (Fable): 48% used · resets Nov 26, 12:59am (Asia/Seoul)` from `claude -p /usage`. */
const CLAUDE_LINE = /^Current (session|week)(?: \(([^)]{1,100})\))?: (\d{1,3}(?:\.\d+)?)% used(?: · resets (.{1,80}))?$/;
const CLAUDE_RESET = /^(?:([A-Z][a-z]{2}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([A-Za-z0-9_+/-]{1,64})\)$/;

/** `Gemini Models<TAB>Weekly Limit Remaining<TAB>99%<TAB>2026-12-01T06:52:52Z` from `agy -p /quota`. */
const AGY_WINDOWS: Readonly<Record<string, number>> = { "five hour": FIVE_HOURS, daily: DAY, weekly: WEEK };

/** Every `Current …` line of `claude -p /usage`. Lines it does not know are left out. */
export function parseClaudeUsage(output: string, now: Date): UsageLimit[] {
  const limits: UsageLimit[] = [];
  for (const line of output.split("\n")) {
    const match = CLAUDE_LINE.exec(line.trim());
    if (match === null) continue;
    const [, span, scope, used, reset] = match;
    limits.push({
      name: scope === undefined || scope.toLowerCase() === "all models" ? "All models" : scope,
      usedPercent: clampPercent(Number(used)),
      resetsAt: reset === undefined ? null : claudeReset(reset, now),
      window: span === "session" ? FIVE_HOURS : WEEK,
    });
  }
  return limits;
}

/** A wall-clock reset in the named time zone, on the next such date from `now`. */
export function claudeReset(text: string, now: Date): string | null {
  const match = CLAUDE_RESET.exec(text.trim());
  if (match === null) return null;
  const [, month, day, hour, minute, half, zone] = match;
  if (zone === undefined || hour === undefined || half === undefined) return null;
  const today = zonedParts(now, zone);
  if (today === null) return null;
  const monthIndex = month === undefined ? today.month : MONTHS.indexOf(month.toLowerCase());
  if (monthIndex === -1) return null;
  const clock = { hour: (Number(hour) % 12) + (half === "pm" ? 12 : 0), minute: Number(minute ?? "0") };
  const date = day === undefined ? today.day : Number(day);
  for (const year of [today.year, today.year + 1]) {
    const at = fromZoned({ year, month: monthIndex, day: date, ...clock }, zone);
    if (at > now.getTime() - 60_000) return new Date(at).toISOString();
  }
  return null;
}

/** Each family and window of `agy -p /quota`. The CLI reports what remains, so used is the rest. */
export function parseAntigravityQuota(output: string): UsageLimit[] {
  const limits: UsageLimit[] = [];
  for (const line of output.split("\n")) {
    const [family, window, remaining, reset] = line.split("\t").map((cell) => cell.trim());
    if (family === undefined || window === undefined || remaining === undefined) continue;
    const percent = /^(\d{1,3}(?:\.\d+)?)%$/.exec(remaining);
    const span = /^(.+?) limit remaining$/i.exec(window);
    if (percent === null || span === null || family.length === 0) continue;
    const resetsAt = reset !== undefined && Number.isFinite(Date.parse(reset)) ? new Date(reset).toISOString() : null;
    limits.push({
      name: family.replace(/ models$/i, ""),
      usedPercent: clampPercent(100 - Number(percent[1])),
      resetsAt,
      window: AGY_WINDOWS[(span[1] ?? "").toLowerCase()] ?? null,
    });
  }
  return limits;
}

export type CodexUsage = { readonly plan: string | null; readonly limits: UsageLimit[] };

/**
 * The result of the Codex app server's `account/rateLimits/read`.
 * `rateLimitsByLimitId.codex` is the main allowance when the CLI sends both views.
 * A window with no duration uses 5 hours and a week on a paid plan, and a month and a week on Free or Go.
 * Behaviour follows t3code (MIT); this parser is ours.
 */
export function parseCodexRateLimits(result: unknown, now: Date): CodexUsage {
  const root = record(result);
  const byId = record(root?.["rateLimitsByLimitId"]);
  const snapshot = record(byId?.["codex"]) ?? record(root?.["rateLimits"]);
  if (snapshot === null) return { plan: null, limits: [] };
  const plan = text(snapshot["planType"]);
  const limitId = text(snapshot["limitId"]);
  if (limitId !== null && limitId !== "codex") return { plan: planLabel(plan), limits: [] };
  const name = text(snapshot["limitName"]) ?? "Codex";
  const monthly = plan !== null && (plan.toLowerCase() === "free" || plan.toLowerCase() === "go");
  const windows = [
    codexWindow(snapshot["primary"], name, now, monthly ? MONTH : FIVE_HOURS),
    codexWindow(snapshot["secondary"], name, now, WEEK),
  ].flat();
  return { plan: planLabel(plan), limits: windows };
}

/** `cursor-agent about --format json` names the plan; it reports no usage figure. */
export function parseCursorPlan(output: string): string | null {
  try {
    return text(record(JSON.parse(output))?.["subscriptionTier"]);
  } catch {
    return null;
  }
}

export type GrokUsage = { readonly plan: string | null; readonly limits: UsageLimit[]; readonly unknown: string | null };

const GROK_TEAM = "Usage limits are managed by your team";

/**
 * `grok usage --json` on the plan route. A team-managed sentence is the only text this treats as a
 * known answer. Any other output, including JSON whose fields were not part of a checked report, is
 * left unknown rather than turned into a percent.
 */
export function parseGrokUsage(output: string): GrokUsage {
  const text = output.trim();
  if (text === GROK_TEAM || text === `${GROK_TEAM}.`) return { plan: null, limits: [], unknown: GROK_TEAM };
  return { plan: null, limits: [], unknown: "No usage reported" };
}

/** A failed `grok usage` whose message says the plan cannot be shown here, or that nobody is signed in. */
export function grokFailure(message: string): string | null {
  if (message.includes("can't show your plan's usage") || message.includes("can't report usage yet")) {
    return "Grok cannot report usage here";
  }
  if (/not signed in/i.test(message)) return "Not signed in";
  return null;
}

function codexWindow(value: unknown, name: string, now: Date, fallback: number): UsageLimit[] {
  const window = record(value);
  const used = window?.["usedPercent"];
  if (window === null || typeof used !== "number" || !Number.isFinite(used)) return [];
  const reset = window["resetsAt"];
  return [
    {
      name,
      usedPercent: clampPercent(used),
      resetsAt: typeof reset === "number" ? resetFromEpochSeconds(reset, now) : null,
      window: minutes(window["windowDurationMins"]) ?? fallback,
    },
  ];
}

export type ClaudeControl = { readonly plan: string | null; readonly limits: UsageLimit[]; readonly answered: boolean };

/**
 * The inner `get_usage` response. Utilization is already 0–100.
 * `model_scoped` entries (for example Fable) are weekly limits under their display name.
 */
export function parseClaudeControl(result: unknown): ClaudeControl {
  const body = record(result);
  if (body === null) return { plan: null, limits: [], answered: false };
  const plan = planLabel(text(body["subscription_type"]));
  if (body["rate_limits_available"] !== true) return { plan, limits: [], answered: body["rate_limits_available"] === false };
  const limitsRoot = record(body["rate_limits"]);
  if (limitsRoot === null) return { plan, limits: [], answered: true };
  const limits: UsageLimit[] = [];
  claudeControlWindow(limits, limitsRoot["five_hour"], "All models", FIVE_HOURS);
  claudeControlWindow(limits, limitsRoot["seven_day"], "All models", WEEK);
  if (Array.isArray(limitsRoot["model_scoped"])) {
    for (const entry of limitsRoot["model_scoped"]) {
      const name = text(record(entry)?.["display_name"]);
      if (name !== null) claudeControlWindow(limits, entry, name, WEEK);
    }
  }
  return { plan, limits, answered: true };
}

const CURSOR_FIGURES = [
  ["totalPercentUsed", "Overall"],
  ["autoPercentUsed", "Cursor Models"],
  ["apiPercentUsed", "Other Models"],
] as const;

/** `GetCurrentPeriodUsage`: percents on `planUsage`, cycle bounds as epoch milliseconds. */
export function parseCursorPeriod(result: unknown): UsageLimit[] {
  const body = record(result);
  const plan = record(body?.["planUsage"]);
  if (body === null || plan === null) return [];
  const start = epochMillis(body["billingCycleStart"]);
  const end = epochMillis(body["billingCycleEnd"]);
  const resetsAt = end === null ? null : new Date(end).toISOString();
  const span = start !== null && end !== null && end > start ? Math.round((end - start) / 60_000) : null;
  const window = span !== null && span >= 1 && span <= MAX_WINDOW ? span : null;
  const limits: UsageLimit[] = [];
  for (const [key, name] of CURSOR_FIGURES) {
    const used = plan[key];
    if (typeof used !== "number" || !Number.isFinite(used)) continue;
    limits.push({ name, usedPercent: clampPercent(used), resetsAt, window });
  }
  return limits;
}

/**
 * Grok billing `?format=credits`. A missing percent with a complete weekly or monthly period is 0,
 * which is how that API omits an unused allowance.
 */
export function parseGrokBilling(result: unknown): GrokUsage {
  const config = record(record(result)?.["config"]);
  if (config === null) return { plan: null, limits: [], unknown: "No usage reported" };
  const period = record(config["currentPeriod"]);
  const kind = periodKind(text(period?.["type"]));
  const start = isoMillis(period?.["start"]);
  const end = isoMillis(period?.["end"]);
  const complete = (kind === "weekly" || kind === "monthly") && start !== null && end !== null && start < end;
  const reported = config["creditUsagePercent"];
  const used = reported === undefined && complete ? 0 : reported;
  if (typeof used !== "number" || !Number.isFinite(used)) return { plan: null, limits: [], unknown: "No usage reported" };
  const span = start !== null && end !== null && end > start ? Math.round((end - start) / 60_000) : null;
  return {
    plan: null,
    limits: [
      {
        name: kind === "weekly" ? "Weekly" : kind === "monthly" ? "Monthly" : "Subscription",
        usedPercent: clampPercent(used),
        resetsAt: isoInstant(period?.["end"]),
        window: span !== null && span >= 1 && span <= MAX_WINDOW ? span : null,
      },
    ],
    unknown: null,
  };
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number };

function zonedParts(at: Date, zone: string): Wall | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    }).formatToParts(at);
  } catch {
    return null;
  }
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  return { year: part("year"), month: part("month") - 1, day: part("day"), hour: part("hour"), minute: part("minute") };
}

/** The instant whose wall clock in `zone` reads `wall`. */
function fromZoned(wall: Wall, zone: string): number {
  const guess = Date.UTC(wall.year, wall.month, wall.day, wall.hour, wall.minute);
  let at = guess;
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = zonedParts(new Date(at), zone);
    if (seen === null) return guess;
    at = guess - (Date.UTC(seen.year, seen.month, seen.day, seen.hour, seen.minute) - at);
  }
  return at;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, 200) : null;
}

function capitalize(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function planLabel(value: string | null): string | null {
  if (value === null || !/^[A-Za-z][A-Za-z0-9 .+-]{0,40}$/.test(value)) return null;
  return capitalize(value);
}

function minutes(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_WINDOW ? value : null;
}

function claudeControlWindow(limits: UsageLimit[], value: unknown, name: string, window: number): void {
  const row = record(value);
  const used = row?.["utilization"];
  if (row === null || typeof used !== "number" || !Number.isFinite(used)) return;
  limits.push({ name, usedPercent: clampPercent(used), resetsAt: isoInstant(row["resets_at"]), window });
}

function periodKind(value: string | null): "weekly" | "monthly" | "other" {
  const kind = value?.replace(/^USAGE_PERIOD_TYPE_/, "") ?? "";
  if (kind === "WEEKLY") return "weekly";
  if (kind === "MONTHLY") return "monthly";
  return "other";
}

function isoInstant(value: unknown): string | null {
  const at = isoMillis(value);
  return at === null ? null : new Date(at).toISOString();
}

function isoMillis(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

/** Epoch milliseconds, or seconds when the magnitude is a Unix timestamp. */
function epochMillis(value: unknown): number | null {
  const raw = typeof value === "number" ? value : typeof value === "string" && /^\d{1,16}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return raw >= 1e12 ? raw : raw * 1000;
}
