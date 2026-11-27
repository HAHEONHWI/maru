import { readableMessage } from "./message.mjs";

export const PRODUCTS = ["gmail", "calendar", "drive"];

export const SCOPES = {
  gmail: [
    "openid",
    "email",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.send",
  ],
  calendar: [
    "openid",
    "email",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/calendar.readonly",
  ],
  drive: ["openid", "email", "https://www.googleapis.com/auth/drive"],
};

export function isProduct(value) {
  return PRODUCTS.includes(value);
}

export function definitions(product) {
  const tools = toolsFor(product);
  if (tools === undefined) return undefined;
  return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export function redactText(text, secrets) {
  let out = String(text);
  const needles = secrets.filter((value) => value.length >= 4).sort((left, right) => right.length - left.length);
  for (const needle of needles) out = out.split(needle).join("[redacted]");
  return out;
}

/**
 * @param {string} product
 * @param {string} name
 * @param {unknown} args
 * @param {(path: string, init?: { method?: string, body?: string }) => Promise<unknown>} api
 */
export async function invoke(product, name, args, api) {
  const tools = toolsFor(product);
  const tool = tools?.find((item) => item.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
    throw new Error("the arguments must be an object");
  }
  return tool.handler(args ?? {}, api);
}

function toolsFor(product) {
  if (product === "gmail") return gmailTools;
  if (product === "calendar") return calendarTools;
  if (product === "drive") return driveTools;
  return undefined;
}

function fail(message) {
  throw new Error(message);
}

function stringArg(args, name, optional = false) {
  const value = args?.[name];
  if (value === undefined || value === null) {
    if (optional) return undefined;
    fail(`the argument ${name} is required`);
  }
  if (typeof value !== "string" || value.trim().length === 0) fail(`the argument ${name} must be a string`);
  return value;
}

function countArg(args, name, fallback, max) {
  const value = args?.[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) fail(`the argument ${name} must be a positive integer`);
  return Math.min(value, max);
}

function offsetArg(args, name) {
  const value = args?.[name];
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) fail(`the argument ${name} must be a whole number from 0`);
  return value;
}

function headerSafe(value) {
  return String(value).replace(/[\r\n]+/g, " ").trim();
}

function utf8(value) {
  return new TextEncoder().encode(value);
}

function base64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64Url(bytes) {
  return base64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function encodeSubject(value) {
  const text = headerSafe(value);
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return `=?UTF-8?B?${base64(utf8(text))}?=`;
}

function rawMessage(to, subject, body, cc) {
  const headers = [`To: ${headerSafe(to)}`];
  if (cc !== undefined && cc.length > 0) headers.push(`Cc: ${headerSafe(cc)}`);
  headers.push(`Subject: ${encodeSubject(subject)}`);
  headers.push("MIME-Version: 1.0");
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push("Content-Transfer-Encoding: base64");
  const encoded = base64(utf8(String(body))).replace(/(.{76})/g, "$1\r\n");
  return base64Url(utf8(`${headers.join("\r\n")}\r\n\r\n${encoded}\r\n`));
}

function eventTime(value) {
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text };
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return { dateTime: text };
  return fail("a date must be 2026-01-02 or an RFC 3339 timestamp");
}

function attendeesOf(args) {
  if (!Array.isArray(args?.attendees)) return undefined;
  return args.attendees.filter((item) => typeof item === "string").map((email) => ({ email }));
}

const gmailTools = [
  {
    name: "gmail_search_messages",
    description: "Search the mailbox with a Gmail query and return matching message ids.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "A Gmail search query, for example newer_than:7d" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
    },
    handler: async (args, api) => {
      const query = stringArg(args, "query");
      const limit = countArg(args, "limit", 10, 50);
      const body = await api(`/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${limit}`);
      return { messages: body?.messages ?? [] };
    },
  },
  {
    name: "gmail_get_message",
    description:
      "Read one message by id: subject, from, to, cc, date, the body as plain text, and attachment names and sizes. A long body is cut; bodyCut then names the offset to read on from.",
    inputSchema: {
      type: "object",
      properties: {
        message_id: { type: "string" },
        offset: { type: "integer", minimum: 0, description: "Character offset in the body to start from, from bodyCut of an earlier call" },
      },
      required: ["message_id"],
    },
    handler: async (args, api) => {
      const id = stringArg(args, "message_id");
      const offset = offsetArg(args, "offset");
      const message = await api(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
      return readableMessage(message, { offset });
    },
  },
  {
    name: "gmail_create_draft",
    description: "Create a draft in the mailbox. The user still decides whether to send it.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Comma separated addresses" },
        cc: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["to", "body"],
    },
    handler: async (args, api) => {
      const to = stringArg(args, "to");
      const body = stringArg(args, "body");
      const subject = stringArg(args, "subject", true) ?? "";
      const cc = stringArg(args, "cc", true);
      const raw = rawMessage(to, subject, body, cc);
      return api("/gmail/v1/users/me/drafts", { method: "POST", body: JSON.stringify({ message: { raw } }) });
    },
  },
  {
    name: "gmail_send_message",
    description: "Send a message to other people. This reaches their mailboxes.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Comma separated addresses" },
        cc: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
      },
      required: ["to", "body"],
    },
    handler: async (args, api) => {
      const to = stringArg(args, "to");
      const body = stringArg(args, "body");
      const subject = stringArg(args, "subject", true) ?? "";
      const cc = stringArg(args, "cc", true);
      const raw = rawMessage(to, subject, body, cc);
      return api("/gmail/v1/users/me/messages/send", { method: "POST", body: JSON.stringify({ raw }) });
    },
  },
];

const calendarTools = [
  {
    name: "calendar_list_calendars",
    description: "List calendars on the account.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 100 } },
    },
    handler: async (args, api) => {
      const limit = countArg(args, "limit", 50, 100);
      return api(`/calendar/v3/users/me/calendarList?maxResults=${String(limit)}`);
    },
  },
  {
    name: "calendar_list_events",
    description: "List events in a calendar between two RFC 3339 times.",
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: { type: "string", description: "Defaults to primary" },
        time_min: { type: "string", description: "RFC 3339 start of the window" },
        time_max: { type: "string", description: "RFC 3339 end of the window" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["time_min"],
    },
    handler: async (args, api) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const timeMin = stringArg(args, "time_min");
      const timeMax = stringArg(args, "time_max", true);
      const limit = countArg(args, "limit", 25, 100);
      const params = new URLSearchParams({ timeMin, maxResults: String(limit), singleEvents: "true", orderBy: "startTime" });
      if (timeMax !== undefined) params.set("timeMax", timeMax);
      return api(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events?${params.toString()}`);
    },
  },
  {
    name: "calendar_create_event",
    description: "Create an event on a calendar.",
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: { type: "string", description: "Defaults to primary" },
        summary: { type: "string" },
        start: { type: "string", description: "RFC 3339 or a date like 2026-01-02" },
        end: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "start", "end"],
    },
    handler: async (args, api) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const summary = stringArg(args, "summary");
      const start = stringArg(args, "start");
      const end = stringArg(args, "end");
      const description = stringArg(args, "description", true);
      const attendees = attendeesOf(args);
      const body = {
        summary,
        start: eventTime(start),
        end: eventTime(end),
        ...(description === undefined ? {} : { description }),
        ...(attendees === undefined ? {} : { attendees }),
      };
      return api(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events?sendUpdates=none`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
  },
  {
    name: "calendar_update_event",
    description: "Change an existing event. Invitations are not sent.",
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: { type: "string", description: "Defaults to primary" },
        event_id: { type: "string" },
        summary: { type: "string" },
        start: { type: "string", description: "RFC 3339 or a date like 2026-01-02" },
        end: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["event_id"],
    },
    handler: async (args, api) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const id = stringArg(args, "event_id");
      const summary = stringArg(args, "summary", true);
      const start = stringArg(args, "start", true);
      const end = stringArg(args, "end", true);
      const description = stringArg(args, "description", true);
      const attendees = attendeesOf(args);
      if (summary === undefined && start === undefined && end === undefined && description === undefined && attendees === undefined) {
        fail("the event needs a field to change");
      }
      const body = {
        ...(summary === undefined ? {} : { summary }),
        ...(start === undefined ? {} : { start: eventTime(start) }),
        ...(end === undefined ? {} : { end: eventTime(end) }),
        ...(description === undefined ? {} : { description }),
        ...(attendees === undefined ? {} : { attendees }),
      };
      return api(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}?sendUpdates=none`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
    },
  },
  {
    name: "calendar_delete_event",
    description: "Delete an event from a calendar. This cannot be undone.",
    inputSchema: {
      type: "object",
      properties: {
        calendar_id: { type: "string", description: "Defaults to primary" },
        event_id: { type: "string" },
      },
      required: ["event_id"],
    },
    handler: async (args, api) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const id = stringArg(args, "event_id");
      await api(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`, { method: "DELETE" });
      return { deleted: id };
    },
  },
];

const driveTools = [
  {
    name: "drive_search_files",
    description: "Search Drive files with a Drive query and return ids, names, and links.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "A Drive query, for example name contains 'plan'" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["query"],
    },
    handler: async (args, api) => {
      const query = stringArg(args, "query");
      const limit = countArg(args, "limit", 20, 100);
      const fields = "files(id,name,mimeType,modifiedTime,webViewLink),nextPageToken";
      return api(`/drive/v3/files?q=${encodeURIComponent(query)}&pageSize=${limit}&fields=${encodeURIComponent(fields)}`);
    },
  },
  {
    name: "drive_get_file",
    description: "Read one file's metadata and link by id.",
    inputSchema: {
      type: "object",
      properties: { file_id: { type: "string" } },
      required: ["file_id"],
    },
    handler: async (args, api) => {
      const id = stringArg(args, "file_id");
      const fields = "id,name,mimeType,modifiedTime,webViewLink,owners(emailAddress),parents,size";
      return api(`/drive/v3/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`);
    },
  },
  {
    name: "drive_share_file",
    description: "Share a file with another person. This cannot be undone quietly.",
    inputSchema: {
      type: "object",
      properties: {
        file_id: { type: "string" },
        email: { type: "string" },
        role: { type: "string", description: "reader, commenter, or writer" },
      },
      required: ["file_id", "email"],
    },
    handler: async (args, api) => {
      const id = stringArg(args, "file_id");
      const email = stringArg(args, "email");
      const role = stringArg(args, "role", true) ?? "reader";
      if (role !== "reader" && role !== "commenter" && role !== "writer") fail("a role must be reader, commenter, or writer");
      return api(`/drive/v3/files/${encodeURIComponent(id)}/permissions`, {
        method: "POST",
        body: JSON.stringify({ type: "user", role, emailAddress: email }),
      });
    },
  },
  {
    name: "drive_delete_file",
    description: "Delete a file. This cannot be undone from here.",
    inputSchema: {
      type: "object",
      properties: { file_id: { type: "string" } },
      required: ["file_id"],
    },
    handler: async (args, api) => {
      const id = stringArg(args, "file_id");
      await api(`/drive/v3/files/${encodeURIComponent(id)}`, { method: "DELETE" });
      return { deleted: id };
    },
  },
];
