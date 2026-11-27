import { openLoggedIn, imapDate } from "./imap.mjs";
import { parseRfc822 } from "./mime.mjs";

const READ = "iCloud Mail could not read the mailbox.";
const MISSING = "iCloud Mail could not read that message.";
const NO_INBOX = "iCloud Mail did not list INBOX.";

const tools = [
  {
    name: "icloud_list_mailboxes",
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
    name: "icloud_list_messages",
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
    name: "icloud_get_message",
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
        serverInfo: { name: "icloud-mail", version: "1.0.0" },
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
      await currentSession();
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
