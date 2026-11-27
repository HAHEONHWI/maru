import { isPlainObject } from "@chaeyn/maru-protocol";

/** A time the helper sets: a whole day in the Mac's own time zone, or an instant. */
export type When = { readonly date: string } | { readonly ms: number };

export type HelperRequest = Readonly<Record<string, unknown>> & { readonly op: string };

export class PlanError extends Error {}

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Checks one tool call and turns it into the request the helper runs. The rules are the ones of the
 * app-specific password bridge: unknown fields, a date-time without an offset, and a range longer
 * than 366 days are refused before anything runs on the Mac.
 */
export function planCall(tool: string, raw: unknown, now: number): HelperRequest {
  const args = raw === undefined ? {} : raw;
  if (!isPlainObject(args)) throw new PlanError("arguments must be an object");
  switch (tool) {
    case "icloud_mail_list_mailboxes":
      only(args, []);
      return { op: "mail_mailboxes" };
    case "icloud_mail_list_messages": {
      only(args, ["mailbox", "since", "unread", "limit"]);
      if (args.unread !== undefined && typeof args.unread !== "boolean") throw new PlanError("unread must be a boolean");
      const since = optional(args, "since", 10);
      if (since !== null && !DATE.test(since)) throw new PlanError("since must be a date, YYYY-MM-DD");
      return {
        op: "mail_messages",
        mailbox: mailboxOf(args),
        since: since === null ? null : midnightUtc(since),
        unread: args.unread === true,
        limit: integer(args, "limit", 20, 1, 50),
      };
    }
    case "icloud_mail_get_message":
      only(args, ["mailbox", "uid"]);
      return { op: "mail_get", mailbox: mailboxOf(args), uid: required(integerOrNull(args, "uid", 1, Number.MAX_SAFE_INTEGER), "uid") };
    case "icloud_calendar_list_calendars":
      only(args, []);
      return { op: "calendars", kind: "event" };
    case "icloud_calendar_list_events": {
      only(args, ["from", "to", "calendar", "query", "limit"]);
      const from = args.from === undefined ? now : instant(text(args, "from", 40), "from");
      const to = args.to === undefined ? from + 7 * DAY_MS : instant(text(args, "to", 40), "to");
      if (to <= from) throw new PlanError("to must be after from");
      if (to - from > 366 * DAY_MS) throw new PlanError("the range can be at most 366 days");
      return {
        op: "events",
        from,
        to,
        calendar: optional(args, "calendar", 512),
        query: optional(args, "query", 200),
        limit: integer(args, "limit", 50, 1, 250),
      };
    }
    case "icloud_calendar_get_event":
      only(args, ["id"]);
      return { op: "event", id: text(args, "id", 512) };
    case "icloud_calendar_create_event": {
      only(args, ["calendar", "title", "start", "end", "location", "description", "attendees"]);
      noAttendees(args);
      const start = when(text(args, "start", 40), "start");
      const end = args.end === undefined ? defaultEnd(start) : when(text(args, "end", 40), "end");
      const allDay = sameKind(start, end);
      return {
        op: "create_event",
        calendar: text(args, "calendar", 512),
        title: text(args, "title", 500),
        start,
        end,
        allDay,
        location: optional(args, "location", 500),
        description: optional(args, "description", 8_000),
      };
    }
    case "icloud_calendar_update_event": {
      only(args, ["id", "title", "start", "end", "location", "description", "attendees"]);
      noAttendees(args);
      const start = args.start === undefined ? null : when(text(args, "start", 40), "start");
      const end = args.end === undefined ? null : when(text(args, "end", 40), "end");
      const allDay = start !== null && end !== null ? sameKind(start, end) : start !== null ? "date" in start : null;
      const change = {
        op: "update_event",
        id: text(args, "id", 512),
        title: optional(args, "title", 500),
        start,
        end: end ?? (start !== null && "date" in start ? defaultEnd(start) : null),
        allDay,
        location: optional(args, "location", 500),
        description: optional(args, "description", 8_000),
      };
      if (change.title === null && start === null && end === null && change.location === null && change.description === null) {
        throw new PlanError("give at least one field to change");
      }
      return change;
    }
    case "icloud_calendar_delete_event":
      only(args, ["id"]);
      return { op: "delete_event", id: text(args, "id", 512) };
    case "icloud_reminders_list_lists":
      only(args, []);
      return { op: "calendars", kind: "reminder" };
    case "icloud_reminders_list": {
      only(args, ["list", "status", "limit"]);
      const status = args.status ?? "open";
      if (status !== "open" && status !== "completed" && status !== "all") throw new PlanError("status must be open, completed, or all");
      return { op: "reminders", list: optional(args, "list", 512), status, limit: integer(args, "limit", 50, 1, 250) };
    }
    case "icloud_reminders_create": {
      only(args, ["list", "title", "due", "notes", "priority"]);
      const due = optional(args, "due", 40);
      return {
        op: "create_reminder",
        list: text(args, "list", 512),
        title: text(args, "title", 500),
        due: due === null ? null : when(due, "due"),
        notes: optional(args, "notes", 4_000),
        priority: integerOrNull(args, "priority", 1, 9),
      };
    }
    case "icloud_reminders_complete":
      only(args, ["id"]);
      return { op: "complete_reminder", id: text(args, "id", 512) };
    case "icloud_contacts_search":
      only(args, ["query", "limit"]);
      return { op: "contacts", query: text(args, "query", 200), limit: integer(args, "limit", 20, 1, 50) };
    case "icloud_contacts_get":
      only(args, ["id"]);
      return { op: "contact", id: text(args, "id", 512) };
    default:
      throw new PlanError("this connection has no tool with that name");
  }
}

function only(args: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new PlanError(`unknown field ${key.slice(0, 40)}`);
  }
}

function text(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim().length === 0) throw new PlanError(`${key} is required`);
  if (value.length > max) throw new PlanError(`${key} is too long`);
  return value;
}

function optional(args: Record<string, unknown>, key: string, max: number): string | null {
  if (args[key] === undefined) return null;
  const value = args[key];
  if (typeof value !== "string") throw new PlanError(`${key} must be text`);
  if (value.length > max) throw new PlanError(`${key} is too long`);
  return value;
}

function integerOrNull(args: Record<string, unknown>, key: string, min: number, max: number): number | null {
  const value = args[key];
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new PlanError(`${key} must be a whole number from ${String(min)} to ${String(max)}`);
  }
  return value;
}

function integer(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  return integerOrNull(args, key, min, max) ?? fallback;
}

function required<T>(value: T | null, key: string): T {
  if (value === null) throw new PlanError(`${key} is required`);
  return value;
}

function mailboxOf(args: Record<string, unknown>): string {
  return optional(args, "mailbox", 300) ?? "INBOX";
}

function noAttendees(args: Record<string, unknown>): void {
  if (args.attendees !== undefined) {
    throw new PlanError("an iCloud connection on a Mac cannot invite attendees. Use an app-specific password connection for an event with attendees.");
  }
}

function when(value: string, key: string): When {
  if (DATE.test(value)) {
    midnightUtc(value);
    return { date: value };
  }
  return { ms: instant(value, key) };
}

function instant(value: string, key: string): number {
  if (DATE.test(value)) return midnightUtc(value);
  if (!DATE_TIME.test(value)) throw new PlanError(`${key} needs a date, YYYY-MM-DD, or a date-time with Z or an offset`);
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new PlanError(`${key} is not a real date`);
  return ms;
}

function midnightUtc(value: string): number {
  const match = DATE.exec(value);
  if (match === null) throw new PlanError("a date must be YYYY-MM-DD");
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (new Date(ms).toISOString().slice(0, 10) !== value) throw new PlanError(`${value} is not a real date`);
  return ms;
}

/** An event with no end is one hour long, or one day for a whole-day event. A date end is exclusive. */
function defaultEnd(start: When): When {
  if ("date" in start) return { date: new Date(midnightUtc(start.date) + DAY_MS).toISOString().slice(0, 10) };
  return { ms: start.ms + 3_600_000 };
}

function sameKind(start: When, end: When): boolean {
  const allDay = "date" in start;
  if (allDay !== "date" in end) throw new PlanError("start and end must both be dates or both be date-times");
  const startMs = "date" in start ? midnightUtc(start.date) : start.ms;
  const endMs = "date" in end ? midnightUtc(end.date) : end.ms;
  if (endMs <= startMs) throw new PlanError("end must be after start");
  return allDay;
}
