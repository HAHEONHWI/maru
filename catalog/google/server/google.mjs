const MODE = process.argv[2] ?? "";
const API_BASE = (process.env.GOOGLE_API_BASE ?? "https://www.googleapis.com").replace(/\/+$/, "");
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL ?? "https://oauth2.googleapis.com/token";
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? "";
const REFRESH_TOKEN = process.env.GOOGLE_REFRESH_TOKEN ?? "";

const hidden = [CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN].filter((value) => value.length >= 4);
let access = { token: "", expiresAt: 0 };

function redact(text) {
  let out = String(text);
  for (const needle of [...hidden].sort((left, right) => right.length - left.length)) {
    out = out.split(needle).join("[redacted]");
  }
  return out;
}

function fail(message) {
  throw new Error(redact(message));
}

function requireCredentials() {
  if (CLIENT_ID.length === 0 || CLIENT_SECRET.length === 0 || REFRESH_TOKEN.length === 0) {
    fail("this connector needs the client id, the client secret, and a refresh token");
  }
}

async function accessToken() {
  if (access.token.length > 0 && Date.now() < access.expiresAt) return access.token;
  requireCredentials();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: REFRESH_TOKEN,
      grant_type: "refresh_token",
    }).toString(),
  });
  const text = await response.text();
  if (!response.ok) fail(`the token refresh failed (${response.status}): ${text}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("the token refresh returned a body that is not JSON");
  }
  const token = typeof parsed.access_token === "string" ? parsed.access_token : "";
  if (token.length === 0) fail("the token refresh returned no access token");
  const seconds = typeof parsed.expires_in === "number" && parsed.expires_in > 0 ? parsed.expires_in : 300;
  if (token.length >= 4 && !hidden.includes(token)) hidden.push(token);
  access = { token, expiresAt: Date.now() + Math.max(seconds - 60, 30) * 1000 };
  return access.token;
}

async function api(path, init = {}) {
  const token = await accessToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    fail(`the Google API answered ${response.status}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
  }
  return body;
}

function headerSafe(value) {
  return String(value).replace(/[\r\n]+/g, " ").trim();
}

function encodeSubject(value) {
  const text = headerSafe(value);
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function rawMessage(to, subject, body, cc) {
  const headers = [`To: ${headerSafe(to)}`];
  if (cc !== undefined && cc.length > 0) headers.push(`Cc: ${headerSafe(cc)}`);
  headers.push(`Subject: ${encodeSubject(subject)}`);
  headers.push("MIME-Version: 1.0");
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push("Content-Transfer-Encoding: base64");
  const encoded = Buffer.from(String(body), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${encoded}\r\n`, "utf8").toString("base64url");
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
    handler: async (args) => {
      const query = stringArg(args, "query");
      const limit = countArg(args, "limit", 10, 50);
      const body = await api(`/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${limit}`);
      return { messages: body?.messages ?? [] };
    },
  },
  {
    name: "gmail_get_message",
    description: "Read one message by id, including its headers and body parts.",
    inputSchema: {
      type: "object",
      properties: { message_id: { type: "string" } },
      required: ["message_id"],
    },
    handler: async (args) => {
      const id = stringArg(args, "message_id");
      return api(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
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
    handler: async (args) => {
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
    handler: async (args) => {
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
    handler: async (args) => {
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
    handler: async (args) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const summary = stringArg(args, "summary");
      const start = stringArg(args, "start");
      const end = stringArg(args, "end");
      const description = stringArg(args, "description", true);
      const attendees = Array.isArray(args?.attendees)
        ? args.attendees.filter((item) => typeof item === "string").map((email) => ({ email }))
        : undefined;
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
    handler: async (args) => {
      const calendar = stringArg(args, "calendar_id", true) ?? "primary";
      const id = stringArg(args, "event_id");
      await api(`/calendar/v3/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      return { deleted: id };
    },
  },
];

function eventTime(value) {
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text };
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return { dateTime: text };
  return fail("a date must be 2026-01-02 or an RFC 3339 timestamp");
}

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
    handler: async (args) => {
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
    handler: async (args) => {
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
    handler: async (args) => {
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
    handler: async (args) => {
      const id = stringArg(args, "file_id");
      await api(`/drive/v3/files/${encodeURIComponent(id)}`, { method: "DELETE" });
      return { deleted: id };
    },
  },
];

const MODES = { gmail: gmailTools, calendar: calendarTools, drive: driveTools };
const tools = MODES[MODE];
if (tools === undefined) {
  process.stderr.write(`unknown mode ${MODE}\n`);
  process.exit(2);
}

const definitions = tools.map(({ handler, ...tool }) => tool);
const handlers = new Map(tools.map((tool) => [tool.name, tool.handler]));

function reply(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function call(name, args) {
  const handler = handlers.get(name);
  if (handler === undefined) return { isError: true, text: `no tool ${name}` };
  if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
    return { isError: true, text: "the arguments must be an object" };
  }
  try {
    return { result: await handler(args ?? {}) };
  } catch (error) {
    return { isError: true, text: redact(error instanceof Error ? error.message : "the call failed") };
  }
}

async function handle(message) {
  const { id, method, params } = message;
  if (method === "initialize") {
    reply({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: `google-${MODE}`, version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    reply({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    reply({ jsonrpc: "2.0", id, result: { tools: definitions } });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const outcome = await call(name, params?.arguments);
    if (outcome.isError === true) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: outcome.text }], isError: true } });
      return;
    }
    reply({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }] },
    });
    return;
  }
  reply({ jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line.length > 0) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        message = null;
      }
      if (message !== null && message.id !== undefined && message.id !== null) {
        void handle(message).catch((error) => {
          reply({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32603, message: redact(error instanceof Error ? error.message : "the call failed") },
          });
        });
      }
    }
    index = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  process.exit(0);
});
