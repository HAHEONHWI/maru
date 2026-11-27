import {
  calendarStore,
  completeReminder,
  createEvent,
  createReminder,
  deleteEvent,
  getEvent,
  listEvents,
  listReminders,
  updateEvent,
} from "./caldav.mjs";
import { contactsStore, getContact, searchContacts } from "./carddav.mjs";
import { DavClient, davCredentials, davEndpoint } from "./dav.mjs";
import { openLoggedIn, imapDate } from "./imap.mjs";
import { parseRfc822 } from "./mime.mjs";

const READ = "iCloud Mail could not read the mailbox.";
const MISSING = "iCloud Mail could not read that message.";
const NO_INBOX = "iCloud Mail did not list INBOX.";

const mailTools = [
  {
    name: "icloud_mail_list_mailboxes",
    description: "List iCloud mailboxes. This does not change the mailbox.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async (args) => {
      rejectUnknown(args, new Set());
      return withMailbox(async (session) => {
        const boxes = await session.listMailboxes("*");
        return { mailboxes: boxes.map((box) => ({ name: box.name, flags: box.flags })) };
      });
    },
  },
  {
    name: "icloud_mail_list_messages",
    description: "List recent messages in a mailbox. since is YYYY-MM-DD. unread limits the list to mail that is not seen. Nothing is marked read.",
    inputSchema: {
      type: "object",
      properties: {
        mailbox: { type: "string", description: "Mailbox name. Defaults to INBOX." },
        since: { type: "string", description: "Only messages on or after this date, YYYY-MM-DD." },
        unread: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["mailbox", "since", "unread", "limit"]));
      const mailbox = mailboxOf(args);
      if (args.since !== undefined && typeof args.since !== "string") fail("since must be a date, YYYY-MM-DD");
      const since = args.since === undefined ? undefined : imapDate(args.since);
      if (args.unread !== undefined && typeof args.unread !== "boolean") fail("unread must be a boolean");
      const limit = limitOf(args);
      return withMailbox(async (session) => {
        const found = await session.search(mailbox, { unread: args.unread === true, since });
        const newest = found.sort((left, right) => left - right).slice(-limit).reverse();
        const fetched = await session.fetchHeaders([...newest].sort((left, right) => left - right));
        const byUid = new Map(fetched.map((item) => [item.uid, item]));
        const messages = [];
        for (const uid of newest) {
          const item = byUid.get(uid);
          if (item === undefined) continue;
          const headers = parseRfc822(item.body);
          messages.push({
            uid,
            unread: !seen(item.flags),
            date: headers.date,
            from: headers.from,
            subject: headers.subject,
          });
        }
        return { mailbox, messages };
      });
    },
  },
  {
    name: "icloud_mail_get_message",
    description: "Read one message: text body and attachment names. Attachment bytes are not returned. The message is not marked read.",
    inputSchema: {
      type: "object",
      properties: {
        mailbox: { type: "string", description: "Mailbox name. Defaults to INBOX." },
        uid: { type: "integer", minimum: 1 },
      },
      required: ["uid"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["mailbox", "uid"]));
      const mailbox = mailboxOf(args);
      const uid = uidOf(args);
      return withMailbox(async (session) => {
        await session.examine(mailbox);
        const item = await session.fetchMessage(uid);
        if (item === null) fail(MISSING);
        const parsed = parseRfc822(item.body);
        return {
          mailbox,
          uid,
          unread: !seen(item.flags),
          date: parsed.date,
          from: parsed.from,
          subject: parsed.subject,
          text: parsed.text,
          attachments: parsed.attachments,
        };
      });
    },
  },
];

const DATE_HELP = "YYYY-MM-DD for a whole day, or an ISO date-time with Z or an offset, like 2026-11-30T09:00:00+09:00.";
const ID_HELP = "An id this connector returned.";
const DAY_MS = 86_400_000;

const calendarTools = [
  {
    name: "icloud_calendar_list_calendars",
    description: "List iCloud calendars that hold events. Each has an id for the other calendar tools.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async (args) => {
      rejectUnknown(args, new Set());
      return { calendars: await (await calendars()).collections("VEVENT") };
    },
  },
  {
    name: "icloud_calendar_list_events",
    description: "List or search events between from and to (default: now to 7 days on, at most 366 days). Repeating events come back once per occurrence. query matches the title, location, and notes.",
    inputSchema: {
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
    handler: async (args) => {
      rejectUnknown(args, new Set(["from", "to", "calendar", "query", "limit"]));
      const from = args.from === undefined ? Date.now() : instantOf(args.from, "from");
      const to = args.to === undefined ? from + 7 * DAY_MS : instantOf(args.to, "to");
      if (to <= from) fail("to must be after from");
      if (to - from > 366 * DAY_MS) fail("the range can be at most 366 days");
      return listEvents(await calendars(), {
        from,
        to,
        calendar: optionalText(args, "calendar", 512),
        query: optionalText(args, "query", 200),
        limit: intOf(args, "limit", 50, 250),
      });
    },
  },
  {
    name: "icloud_calendar_get_event",
    description: "Read one event: time, place, notes, organizer, attendees, and the repeat rule.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: ID_HELP } },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["id"]));
      return getEvent(await calendars(), requiredText(args, "id", 512));
    },
  },
  {
    name: "icloud_calendar_create_event",
    description: "Create an event. With attendees, iCloud emails each one an invitation, so ask the user first.",
    inputSchema: {
      type: "object",
      properties: {
        calendar: { type: "string", description: "A calendar id from icloud_calendar_list_calendars." },
        title: { type: "string" },
        start: { type: "string", description: DATE_HELP },
        end: { type: "string", description: `${DATE_HELP} Defaults to one hour, or one day for a whole-day event.` },
        location: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" }, description: "Email addresses to invite." },
      },
      required: ["calendar", "title", "start"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["calendar", "title", "start", "end", "location", "description", "attendees"]));
      return createEvent(await calendars(), appleId(), {
        calendar: requiredText(args, "calendar", 512),
        title: requiredText(args, "title", 500),
        start: requiredText(args, "start", 40),
        end: optionalText(args, "end", 40),
        location: optionalText(args, "location", 500),
        description: optionalText(args, "description", 8_000),
        attendees: emailsOf(args),
      });
    },
  },
  {
    name: "icloud_calendar_update_event",
    description: "Change an event. Only the given fields change. attendees replaces the list, and iCloud emails each attendee, so ask the user first. A repeating event changes as a whole series.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: ID_HELP },
        title: { type: "string" },
        start: { type: "string", description: DATE_HELP },
        end: { type: "string", description: DATE_HELP },
        location: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["id", "title", "start", "end", "location", "description", "attendees"]));
      const change = {
        id: requiredText(args, "id", 512),
        title: optionalText(args, "title", 500),
        start: optionalText(args, "start", 40),
        end: optionalText(args, "end", 40),
        location: optionalText(args, "location", 500, true),
        description: optionalText(args, "description", 8_000, true),
        attendees: emailsOf(args),
      };
      if (Object.entries(change).every(([key, value]) => key === "id" || value === undefined)) fail("give at least one field to change");
      return updateEvent(await calendars(), appleId(), change);
    },
  },
  {
    name: "icloud_calendar_delete_event",
    description: "Delete an event. A repeating event is deleted as a whole series. This cannot be undone.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: ID_HELP } },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["id"]));
      return deleteEvent(await calendars(), requiredText(args, "id", 512));
    },
  },
];

const reminderTools = [
  {
    name: "icloud_reminders_list_lists",
    description: "List iCloud reminder lists that iCloud serves over CalDAV.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async (args) => {
      rejectUnknown(args, new Set());
      return { lists: await (await calendars()).collections("VTODO") };
    },
  },
  {
    name: "icloud_reminders_list",
    description: "List reminders. status is open (the default), completed, or all. Undated reminders come last.",
    inputSchema: {
      type: "object",
      properties: {
        list: { type: "string", description: "A list id. Defaults to every list." },
        status: { type: "string", enum: ["open", "completed", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 250 },
      },
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["list", "status", "limit"]));
      const status = args.status === undefined ? "open" : args.status;
      if (!["open", "completed", "all"].includes(status)) fail("status must be open, completed, or all");
      return listReminders(await calendars(), {
        list: optionalText(args, "list", 512),
        status,
        limit: intOf(args, "limit", 50, 250),
      });
    },
  },
  {
    name: "icloud_reminders_create",
    description: "Create a reminder in a list.",
    inputSchema: {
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
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["list", "title", "due", "notes", "priority"]));
      return createReminder(await calendars(), {
        list: requiredText(args, "list", 512),
        title: requiredText(args, "title", 500),
        due: optionalText(args, "due", 40),
        notes: optionalText(args, "notes", 4_000),
        priority: args.priority === undefined ? undefined : intOf(args, "priority", 5, 9),
      });
    },
  },
  {
    name: "icloud_reminders_complete",
    description: "Mark one reminder done.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: ID_HELP } },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["id"]));
      return completeReminder(await calendars(), requiredText(args, "id", 512));
    },
  },
];

const contactTools = [
  {
    name: "icloud_contacts_search",
    description: "Search iCloud contacts by name, email, phone, nickname, or company. Read only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["query", "limit"]));
      return searchContacts(await contacts(), requiredText(args, "query", 200), intOf(args, "limit", 20, 50));
    },
  },
  {
    name: "icloud_contacts_get",
    description: "Read one contact: emails, phones, addresses, company, birthday, and note. Photos are not returned.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: ID_HELP } },
      required: ["id"],
      additionalProperties: false,
    },
    handler: async (args) => {
      rejectUnknown(args, new Set(["id"]));
      return getContact(await contacts(), requiredText(args, "id", 512));
    },
  },
];

const tools = [...mailTools, ...calendarTools, ...reminderTools, ...contactTools];

const definitions = tools.map(({ handler, ...tool }) => tool);
const handlers = new Map(tools.map((tool) => [tool.name, tool.handler]));

let current = null;

async function withMailbox(run) {
  let last = new Error(READ);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const session = await currentSession();
    try {
      return await run(session);
    } catch (error) {
      last = error instanceof Error ? error : new Error(READ);
      if (!session.alive() && attempt === 0) {
        drop();
        continue;
      }
      throw last;
    }
  }
  throw last;
}

async function currentSession() {
  if (current !== null && current.alive()) return current;
  drop();
  const session = await openLoggedIn(process.env);
  try {
    const boxes = await session.listMailboxes("INBOX");
    if (!boxes.some((box) => box.name.toUpperCase() === "INBOX")) throw new Error(NO_INBOX);
  } catch (error) {
    session.close();
    throw error;
  }
  current = session;
  return session;
}

function drop() {
  if (current !== null) current.close();
  current = null;
}

let calendarCache = null;
let contactsCache = null;

/** One Apple ID and app-specific password for every service. A store is built on first use and kept. */
async function calendars() {
  if (calendarCache === null) calendarCache = calendarStore(new DavClient(davEndpoint(process.env, "caldav"), davCredentials(process.env)));
  return calendarCache;
}

async function contacts() {
  if (contactsCache === null) contactsCache = contactsStore(new DavClient(davEndpoint(process.env, "carddav"), davCredentials(process.env)));
  return contactsCache;
}

function appleId() {
  return davCredentials(process.env).appleId;
}

const CHECKS = [
  { name: "iCloud Mail", run: () => currentSession() },
  { name: "iCloud Calendar and Reminders", run: async () => (await calendars()).ensureHome() },
  { name: "iCloud Contacts", run: async () => (await contacts()).ensureHome() },
];

/** The connection test: every service signs in, and the error names each one that did not. */
async function checkServices() {
  const failures = new Map();
  for (const check of CHECKS) {
    try {
      await check.run();
    } catch (error) {
      const message = error instanceof Error ? error.message : READ;
      failures.set(message, [...(failures.get(message) ?? []), check.name]);
    }
  }
  if (failures.size === 0) return;
  const parts = [...failures].map(([message, names]) => `${names.join(", ")} failed. ${message}`);
  throw new Error(parts.join(" "));
}

function instantOf(value, field) {
  if (typeof value !== "string" || value.length > 40) fail(`${field} must be a date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = Date.parse(`${value}T00:00:00Z`);
    if (Number.isNaN(time)) fail(`${field} is not a real date`);
    return time;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    fail(`${field} must be YYYY-MM-DD or an ISO date-time with Z or an offset`);
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) fail(`${field} is not a real date-time`);
  return time;
}

function requiredText(args, field, max) {
  const value = optionalText(args, field, max);
  if (value === undefined || value.trim().length === 0) fail(`${field} is required`);
  return value;
}

function optionalText(args, field, max, allowEmpty = false) {
  const value = args[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string") fail(`${field} must be text`);
  if (value.length > max) fail(`${field} is longer than ${String(max)} characters`);
  if (!allowEmpty && value.trim().length === 0) fail(`${field} must not be empty`);
  return value;
}

function intOf(args, field, fallback, max) {
  const value = args[field];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) fail(`${field} must be an integer from 1 to ${String(max)}`);
  return value;
}

function emailsOf(args) {
  const value = args.attendees;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) fail("attendees must be a list of at most 50 email addresses");
  for (const email of value) {
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/.test(email)) {
      fail("each attendee must be an email address");
    }
  }
  return [...new Set(value.map((email) => email.trim()))];
}

function seen(flags) {
  return flags.some((flag) => flag.toLowerCase() === "\\seen");
}

function mailboxOf(args) {
  if (args.mailbox === undefined) return "INBOX";
  if (typeof args.mailbox !== "string" || args.mailbox.length === 0 || args.mailbox.length > 400) fail("mailbox must be a name");
  if (/[\r\n\u0000]/.test(args.mailbox)) fail("a mailbox name contains a character this client will not send");
  return args.mailbox;
}

function uidOf(args) {
  const uid = args.uid;
  if (typeof uid !== "number" || !Number.isInteger(uid) || uid < 1 || uid > 2147483647) fail("uid must be a positive integer");
  return uid;
}

function limitOf(args) {
  if (args.limit === undefined) return 20;
  if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 50) {
    fail("limit must be an integer from 1 to 50");
  }
  return args.limit;
}

function rejectUnknown(args, allowed) {
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) fail(`unknown argument ${key}`);
  }
}

function fail(message) {
  throw new Error(message);
}

function redact(text) {
  let out = String(text);
  for (const secret of [process.env.ICLOUD_APP_PASSWORD, process.env.ICLOUD_APPLE_ID]) {
    if (typeof secret === "string" && secret.length >= 4) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function reply(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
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
        serverInfo: { name: "icloud", version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    reply({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    try {
      await checkServices();
      reply({ jsonrpc: "2.0", id, result: { tools: definitions } });
    } catch (error) {
      reply({ jsonrpc: "2.0", id, error: { code: -32000, message: redact(error instanceof Error ? error.message : READ) } });
    }
    return;
  }
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const handler = handlers.get(name);
    if (handler === undefined) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `no tool ${name}` }], isError: true } });
      return;
    }
    const args = params?.arguments ?? {};
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "the arguments must be an object" }], isError: true } });
      return;
    }
    try {
      const result = await handler(args);
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } });
    } catch (error) {
      reply({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: redact(error instanceof Error ? error.message : READ) }], isError: true },
      });
    }
    return;
  }
  reply({ jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } });
}

let chain = Promise.resolve();
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line.length > 0) {
      let message = null;
      try {
        message = JSON.parse(line);
      } catch {
        message = null;
      }
      if (message !== null && message.id !== undefined && message.id !== null) {
        const request = message;
        chain = chain.then(() => handle(request)).catch((error) => {
          reply({
            jsonrpc: "2.0",
            id: request.id,
            error: { code: -32603, message: redact(error instanceof Error ? error.message : READ) },
          });
        });
      }
    }
    index = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  const timer = setTimeout(() => {
    process.exit(0);
  }, 2000);
  void chain.finally(() => {
    const session = current;
    current = null;
    const done = session === null ? Promise.resolve() : session.logout();
    return done.finally(() => {
      clearTimeout(timer);
      process.exit(0);
    });
  });
});
