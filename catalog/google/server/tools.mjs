import { base64UrlBytes, readableMessage } from "./message.mjs";

export const ATTACHMENT_LIMIT = 20 * 1024 * 1024;

export const MESSAGE_LIMIT = 25 * 1024 * 1024;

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

function wrap(encoded) {
  return encoded.replace(/(.{76})/g, "$1\r\n");
}

function attachmentName(value) {
  return headerSafe(value).replace(/[\\/]/g, "_");
}

function percentEncode(text) {
  return Array.from(utf8(text), (byte) => {
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9!#$&+.^_`|~-]/.test(char)) return char;
    return `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

function draftAttachments(args) {
  const value = args?.attachments;
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail("the argument attachments must be a list");
  const encodedLength = value.reduce((sum, item) => sum + (typeof item?.data === "string" ? item.data.length : 0), 0);
  if (encodedLength > (MESSAGE_LIMIT * 4) / 3) {
    fail(`the attachments are about ${sizeLabel((encodedLength * 3) / 4)} and Gmail's limit is ${sizeLabel(MESSAGE_LIMIT)}. Share a larger file as a Drive link instead`);
  }
  return value.map((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) fail(`attachment ${String(index + 1)} must be an object`);
    const name = attachmentName(stringArg(item, "name"));
    if (name.length === 0) fail(`attachment ${String(index + 1)} needs a file name`);
    const type = headerSafe(stringArg(item, "type", true) ?? "application/octet-stream");
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(type)) fail(`attachment ${name} has an invalid type`);
    const data = stringArg(item, "data");
    let bytes;
    try {
      bytes = base64UrlBytes(data);
    } catch {
      fail(`attachment ${name} is not valid base64`);
    }
    return { name, type, bytes };
  });
}

function rawMessage(to, subject, body, cc, attachments = []) {
  const headers = [`To: ${headerSafe(to)}`];
  if (cc !== undefined && cc.length > 0) headers.push(`Cc: ${headerSafe(cc)}`);
  headers.push(`Subject: ${encodeSubject(subject)}`);
  headers.push("MIME-Version: 1.0");
  const text = ['Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap(base64(utf8(String(body))))];
  if (attachments.length === 0) {
    return base64Url(utf8(`${[...headers, text[0], text[1]].join("\r\n")}\r\n\r\n${text[3]}\r\n`));
  }
  const boundary = `maru-${base64Url(crypto.getRandomValues(new Uint8Array(12)))}`;
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const lines = [headers.join("\r\n"), "", `--${boundary}`, ...text];
  for (const part of attachments) {
    const ascii = part.name.replace(/[^\x20-\x7E]/g, "_").replace(/["]/g, "_");
    const encoded = `UTF-8''${percentEncode(part.name)}`;
    lines.push(
      `--${boundary}`,
      `Content-Type: ${part.type}; name="${ascii}"; name*=${encoded}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${ascii}"; filename*=${encoded}`,
      "",
      wrap(base64(part.bytes)),
    );
  }
  lines.push(`--${boundary}--`, "");
  return base64Url(utf8(lines.join("\r\n")));
}

function checkMessageSize(raw, attachments) {
  const size = Math.floor((raw.length * 3) / 4);
  if (size > MESSAGE_LIMIT) {
    const names = attachments.map((part) => `${part.name} (${sizeLabel(part.bytes.length)})`).join(", ");
    fail(`the message is ${sizeLabel(size)} and Gmail's limit is ${sizeLabel(MESSAGE_LIMIT)}; attachments: ${names}. Share a larger file as a Drive link instead`);
  }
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

function attachmentParts(part, found = []) {
  if (part === null || typeof part !== "object") return found;
  const body = part.body ?? {};
  const filename = typeof part.filename === "string" ? part.filename : "";
  const type = String(part.mimeType ?? "").toLowerCase();
  const attachmentId = typeof body.attachmentId === "string" ? body.attachmentId : undefined;
  if (filename.length > 0 || (attachmentId !== undefined && !type.startsWith("multipart/"))) {
    found.push({
      name: filename,
      type: type || "application/octet-stream",
      size: typeof body.size === "number" ? body.size : 0,
      attachmentId,
      data: typeof body.data === "string" ? body.data : undefined,
    });
    return found;
  }
  if (Array.isArray(part.parts)) for (const child of part.parts) attachmentParts(child, found);
  return found;
}

function pickAttachment(parts, attachmentId, name) {
  if (attachmentId !== undefined) {
    const byId = parts.find((part) => part.attachmentId === attachmentId);
    if (byId !== undefined) return byId;
  }
  if (name !== undefined) {
    const exact = parts.find((part) => part.name === name);
    if (exact !== undefined) return exact;
    const folded = name.normalize("NFC").toLowerCase();
    const loose = parts.find((part) => part.name.normalize("NFC").toLowerCase() === folded);
    if (loose !== undefined) return loose;
  }
  if (attachmentId !== undefined) {
    return { name: name ?? "", type: "application/octet-stream", size: 0, attachmentId, data: undefined };
  }
  return undefined;
}

function sizeLabel(bytes) {
  if (bytes < 1024 * 1024) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function checkSize(size) {
  if (size > ATTACHMENT_LIMIT) {
    fail(`the attachment is ${sizeLabel(size)} and the limit is ${sizeLabel(ATTACHMENT_LIMIT)}`);
  }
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
      "Read one message by id: subject, from, to, cc, date, the body as plain text, and attachments (name, size, type, attachmentId). A long body is cut; bodyCut then names the offset to read on from.",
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
    name: "gmail_get_attachment",
    description:
      "Download one attachment of a message by message id and the attachment id or file name from gmail_get_message. Maru saves the file in your folder and returns its path; read it from there. The limit is 20 MB.",
    inputSchema: {
      type: "object",
      properties: {
        message_id: { type: "string" },
        attachment_id: { type: "string", description: "attachmentId from gmail_get_message" },
        name: { type: "string", description: "The attachment's file name, when there is no attachment id" },
      },
      required: ["message_id"],
    },
    handler: async (args, api) => {
      const id = stringArg(args, "message_id");
      const attachmentId = stringArg(args, "attachment_id", true);
      const name = stringArg(args, "name", true);
      if (attachmentId === undefined && name === undefined) fail("the call needs attachment_id or name");
      const message = await api(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
      const parts = attachmentParts(message?.payload);
      const part = pickAttachment(parts, attachmentId, name);
      if (part === undefined) {
        const names = parts.map((item) => item.name).filter((item) => item.length > 0);
        fail(`the message has no attachment named ${name ?? ""}${names.length > 0 ? `; it has ${names.join(", ")}` : ""}`);
      }
      checkSize(part.size);
      let data = part.data;
      if (data === undefined) {
        const found = await api(
          `/gmail/v1/users/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part.attachmentId ?? "")}`,
        );
        data = typeof found?.data === "string" ? found.data : undefined;
      }
      if (data === undefined) fail("Gmail returned no data for the attachment");
      const size = base64UrlBytes(data).length;
      checkSize(size);
      return {
        messageId: id,
        ...(part.attachmentId === undefined ? {} : { attachmentId: part.attachmentId }),
        name: part.name || name || "attachment",
        type: part.type,
        size,
        encoding: "base64url",
        data,
      };
    },
  },
  {
    name: "gmail_create_draft",
    description:
      "Create a draft in the mailbox, with files attached when needed. The user still decides whether to send it. The whole message must stay under 25 MB; for a larger file, share a Drive link instead.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Comma separated addresses" },
        cc: { type: "string" },
        subject: { type: "string" },
        body: { type: "string" },
        attachments: {
          type: "array",
          description: "Files to attach to the draft",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "File name with extension; any language" },
              type: { type: "string", description: "MIME type, for example application/pdf. Defaults to application/octet-stream" },
              data: { type: "string", description: "The file bytes as base64" },
            },
            required: ["name", "data"],
          },
        },
      },
      required: ["to", "body"],
    },
    handler: async (args, api) => {
      const to = stringArg(args, "to");
      const body = stringArg(args, "body");
      const subject = stringArg(args, "subject", true) ?? "";
      const cc = stringArg(args, "cc", true);
      const attachments = draftAttachments(args);
      const raw = rawMessage(to, subject, body, cc, attachments);
      checkMessageSize(raw, attachments);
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
