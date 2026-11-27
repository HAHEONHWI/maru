import type { McpToolList } from "../connectors/connectors.js";

/** The services macOS asks about one by one (spec 0049, This Mac). */
export const ICLOUD_SERVICES = ["calendar", "reminders", "contacts", "mail"] as const;
export type ICloudService = (typeof ICLOUD_SERVICES)[number];

const DATE_HELP = "YYYY-MM-DD for a whole day, or an ISO date-time with Z or an offset, like 2026-11-30T09:00:00+09:00.";
const ID_HELP = "An id this connector returned.";
const MAILBOX_HELP = "Mailbox name in the iCloud account of Mail on the Mac. Defaults to INBOX.";
const NONE = { type: "object", properties: {}, additionalProperties: false } as const;
const ID_ONLY = {
  type: "object",
  properties: { id: { type: "string", description: ID_HELP } },
  required: ["id"],
  additionalProperties: false,
} as const;

interface MacTool extends McpToolList {
  readonly service: ICloudService;
}

function tool(service: ICloudService, name: string, description: string, inputSchema: unknown): MacTool {
  return { service, name, title: "", description, inputSchema };
}

/**
 * The tools of an iCloud connection on a Mac. The names and arguments are the ones of the
 * app-specific password bridge in catalog/icloud, so a skill or routine works with either.
 */
export const MAC_TOOLS: readonly MacTool[] = [
  tool("mail", "icloud_mail_list_mailboxes", "List the mailboxes of the iCloud account in Mail on the Mac. This does not change the mailbox.", NONE),
  tool(
    "mail",
    "icloud_mail_list_messages",
    "List recent messages in a mailbox. since is YYYY-MM-DD. unread limits the list to mail that is not seen. Nothing is marked read.",
    {
      type: "object",
      properties: {
        mailbox: { type: "string", description: MAILBOX_HELP },
        since: { type: "string", description: "Only messages on or after this date, YYYY-MM-DD." },
        unread: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  ),
  tool(
    "mail",
    "icloud_mail_get_message",
    "Read one message: text body and attachment names. Attachment bytes are not returned. The message is not marked read.",
    {
      type: "object",
      properties: {
        mailbox: { type: "string", description: MAILBOX_HELP },
        uid: { type: "integer", minimum: 1 },
      },
      required: ["uid"],
      additionalProperties: false,
    },
  ),
  tool("calendar", "icloud_calendar_list_calendars", "List iCloud calendars that hold events. Each has an id for the other calendar tools.", NONE),
  tool(
    "calendar",
    "icloud_calendar_list_events",
    "List or search events between from and to (default: now to 7 days on, at most 366 days). Repeating events come back once per occurrence. query matches the title, location, and notes.",
    {
      type: "object",
      properties: {
        from: { type: "string", description: DATE_HELP },
        to: { type: "string", description: DATE_HELP },
        calendar: { type: "string", description: "A calendar id. Defaults to every calendar." },
        query: { type: "string", description: "Only events whose title, location, or notes contain this text." },
        limit: { type: "integer", minimum: 1, maximum: 250 },
      },
      additionalProperties: false,
    },
  ),
  tool("calendar", "icloud_calendar_get_event", "Read one event: time, place, notes, organizer, attendees, and whether it repeats.", ID_ONLY),
  tool(
    "calendar",
    "icloud_calendar_create_event",
    "Create an event. A connection on this Mac cannot invite attendees; use an app-specific password connection for that.",
    {
      type: "object",
      properties: {
        calendar: { type: "string", description: "A calendar id from icloud_calendar_list_calendars." },
        title: { type: "string" },
        start: { type: "string", description: DATE_HELP },
        end: { type: "string", description: `${DATE_HELP} Defaults to one hour, or one day for a whole-day event.` },
        location: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" }, description: "Not supported on this Mac. Leave it out." },
      },
      required: ["calendar", "title", "start"],
      additionalProperties: false,
    },
  ),
  tool(
    "calendar",
    "icloud_calendar_update_event",
    "Change an event. Only the given fields change. A repeating event changes as a whole series. Attendees cannot be changed on this Mac.",
    {
      type: "object",
      properties: {
        id: { type: "string", description: ID_HELP },
        title: { type: "string" },
        start: { type: "string", description: DATE_HELP },
        end: { type: "string", description: DATE_HELP },
        location: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" }, description: "Not supported on this Mac. Leave it out." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  ),
  tool("calendar", "icloud_calendar_delete_event", "Delete an event. A repeating event is deleted as a whole series. This cannot be undone.", ID_ONLY),
  tool("reminders", "icloud_reminders_list_lists", "List iCloud reminder lists.", NONE),
  tool("reminders", "icloud_reminders_list", "List reminders. status is open (the default), completed, or all. Undated reminders come last.", {
    type: "object",
    properties: {
      list: { type: "string", description: "A list id. Defaults to every list." },
      status: { type: "string", enum: ["open", "completed", "all"] },
      limit: { type: "integer", minimum: 1, maximum: 250 },
    },
    additionalProperties: false,
  }),
  tool("reminders", "icloud_reminders_create", "Create a reminder in a list.", {
    type: "object",
    properties: {
      list: { type: "string", description: "A list id from icloud_reminders_list_lists." },
      title: { type: "string" },
      due: { type: "string", description: DATE_HELP },
      notes: { type: "string" },
      priority: { type: "integer", minimum: 1, maximum: 9, description: "1 is high, 5 medium, 9 low." },
    },
    required: ["list", "title"],
    additionalProperties: false,
  }),
  tool("reminders", "icloud_reminders_complete", "Mark one reminder done.", ID_ONLY),
  tool("contacts", "icloud_contacts_search", "Search iCloud contacts by name, email, phone, nickname, or company. Read only.", {
    type: "object",
    properties: {
      query: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 50 },
    },
    required: ["query"],
    additionalProperties: false,
  }),
  tool("contacts", "icloud_contacts_get", "Read one contact: emails, phones, addresses, company, and birthday. Photos are not returned.", ID_ONLY),
];

const BY_NAME = new Map(MAC_TOOLS.map((entry) => [entry.name, entry]));

export function macTool(name: string): MacTool | undefined {
  return BY_NAME.get(name);
}

/** The listing the connection stores. The service tag stays on this side. */
export function macToolList(): McpToolList[] {
  return MAC_TOOLS.map((entry) => ({ name: entry.name, title: entry.title, description: entry.description, inputSchema: entry.inputSchema }));
}
