import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import type { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createMcpClient } from "../connectors/client.js";
import {
  addConnection,
  callConnection,
  listConnectors,
  readConnection,
  readConnector,
  removeConnection,
  testConnection,
  type McpClient,
} from "../connectors/connectors.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import type { SecretStore } from "../secrets/store.js";
import { loadCatalog, shippedCatalogRoot } from "./catalog.js";
import { installPlugin } from "./install.js";
import { readPlugin } from "./read.js";

const NOW = "2026-11-02T03:04:05.000Z";
const ACTOR = "local";
const PASS_A = "synthetic-ada-app-password";
const PASS_B = "synthetic-bob-app-password";
const PASS_BAD = "synthetic-wrong-password";
const PASS_UNI = "pâss-ade-1234";
const BYTE_CANARY = "CANARY-BYTES-NOT-A-FILE";
const ALLOWED = new Set(["LOGIN", "LIST", "EXAMINE", "UID SEARCH", "UID FETCH", "LOGOUT"]);

interface Trace {
  verbs: string[];
  fetches: string[];
  examined: string[];
  user: string | null;
  accepted: boolean;
}

interface FixtureMessage {
  readonly uid: number;
  readonly flags: readonly string[];
  readonly raw: string;
  readonly iso: string;
}

const databases: DatabaseSync[] = [];
const directories: string[] = [];
const clients: McpClient[] = [];
const traces: Trace[] = [];
let imap: tls.Server | null = null;
let imapPort = 0;

const accounts = new Map<string, { password: string; mailboxes: Map<string, FixtureMessage[]> }>();

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "maru-icloud-cert-"));
  directories.push(dir);
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-subj", "/CN=localhost", "-days", "1"], {
    stdio: "ignore",
  });
  seedAccounts();
  imap = tls.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (socket) => {
    socket.on("error", () => undefined);
    attachImap(socket);
  });
  await new Promise<void>((resolve, reject) => {
    imap?.once("error", reject);
    imap?.listen(0, "127.0.0.1", () => {
      const address = imap?.address();
      if (address === null || address === undefined || typeof address === "string") {
        reject(new Error("the fake IMAP server did not bind"));
        return;
      }
      imapPort = address.port;
      resolve();
    });
  });
});

afterAll(async () => {
  if (imap !== null) {
    await new Promise<void>((resolve) => {
      imap?.close(() => {
        resolve();
      });
    });
  }
});

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close?.();
  for (const db of databases.splice(0)) db.close();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
  removeTempDirs();
});

describe("icloud mail catalog", () => {
  it("is a productivity key plugin and never asks for the Apple ID password", () => {
    const root = shippedCatalogRoot();
    if (root === null) throw new Error("shipped catalog missing");
    const entry = loadCatalog(root).find((item) => item.id === "icloud-mail");
    if (entry === undefined) throw new Error("missing icloud-mail");
    expect(entry.category).toBe("productivity");
    expect(entry.website).toBe("https://appleid.apple.com");
    expect(entry.description).toContain("https://appleid.apple.com");
    expect(entry.description).toContain("Sign-In and Security");
    expect(entry.description).toContain("App-Specific Passwords");
    expect(entry.description.toLowerCase()).toContain("never type the apple id password");
    const manifest = readPlugin(entry.dir);
    const connector = manifest.connectors[0];
    if (connector === undefined) throw new Error("missing connector");
    expect(connector.auth).toBe("key");
    expect(connector.keyFields.map((field) => field.label)).toEqual(["Apple ID email", "App-specific password"]);
    expect(connector.keyFields.map((field) => ({ id: field.id, secret: field.secret, name: field.name }))).toEqual([
      { id: "apple-id", secret: false, name: "ICLOUD_APPLE_ID" },
      { id: "app-password", secret: true, name: "ICLOUD_APP_PASSWORD" },
    ]);
    const skill = readFileSync(join(entry.dir, "skills", "icloud-mail", "SKILL.md"), "utf8");
    expect(skill).toContain("https://appleid.apple.com");
    expect(skill).toContain("Sign-In and Security");
    expect(skill).toContain("App-Specific Passwords");
    expect(skill.toLowerCase()).toContain("never the apple id password");
  });
});

describe("icloud mail bridge", () => {
  it("logs in, lists mail, and does not write or print the password", async () => {
    const before = traces.length;
    const exchange = await speak([
      listRequest(1),
      callRequest(2, "icloud_list_mailboxes", {}),
      callRequest(3, "icloud_list_messages", { since: "2026-11-01", limit: 1 }),
      callRequest(4, "icloud_list_messages", { unread: true }),
      callRequest(5, "icloud_get_message", { uid: 10 }),
      callRequest(6, "icloud_list_messages", { mailbox: "Archive & More" }),
      callRequest(7, "icloud_list_messages", { mark: "seen" }),
    ], 7, adaEnv());
    expect(exchange.stdout).not.toContain(PASS_A);
    expect(exchange.stderr).not.toContain(PASS_A);
    const names = toolsOf(exchange, 1).map((tool) => tool.name);
    expect(names).toEqual(["icloud_list_mailboxes", "icloud_list_messages", "icloud_get_message"]);
    const boxes = jsonOf(exchange, 2) as { mailboxes: { name: string }[] };
    expect(boxes.mailboxes.map((box) => box.name)).toEqual(["INBOX", "Sent Messages", "Archive & More"]);
    const since = jsonOf(exchange, 3) as { messages: { uid: number; subject: string }[] };
    expect(since.messages.map((message) => message.subject)).toEqual(["Plan for Monday"]);
    const unread = jsonOf(exchange, 4) as { messages: { uid: number; unread: boolean }[] };
    expect(unread.messages.map((message) => message.uid)).toEqual([10]);
    expect(unread.messages.every((message) => message.unread)).toBe(true);
    const message = jsonOf(exchange, 5) as { text: string; attachments: string[]; subject: string };
    expect(message.subject).toBe("Plan for Monday");
    expect(message.text).toContain("A note about café");
    expect(message.attachments).toEqual(["notes.pdf"]);
    expect(message.text).not.toContain(BYTE_CANARY);
    expect(JSON.stringify(message)).not.toContain(Buffer.from(BYTE_CANARY).toString("base64"));
    const archive = jsonOf(exchange, 6) as { mailbox: string; messages: unknown[] };
    expect(archive.mailbox).toBe("Archive & More");
    expect(archive.messages).toEqual([]);
    const blocked = resultOf(exchange, 7);
    expect(blocked.isError).toBe(true);
    expect(blocked.content?.[0]?.text).toContain("unknown argument mark");
    const trace = traces.slice(before).find((item) => item.user === "ada@example.com" && item.accepted);
    if (trace === undefined) throw new Error("ada did not log in");
    expect(trace.verbs.every((verb) => ALLOWED.has(verb))).toBe(true);
    expect(trace.fetches.every((item) => item.includes("BODY.PEEK"))).toBe(true);
    expect(trace.examined).toContain("Archive &- More");
    expect(JSON.stringify(trace)).not.toContain(PASS_A);
  });

  it("rejects a wrong password without echoing it or the server text", async () => {
    const exchange = await speak([listRequest(1)], 1, { ...adaEnv(), ICLOUD_APP_PASSWORD: PASS_BAD });
    const message = errorOf(exchange, 1);
    expect(message).toContain("The app-specific password was rejected.");
    expect(message).toContain("https://appleid.apple.com");
    expect(message).toContain("Sign-In and Security");
    expect(message).toContain("App-Specific Passwords");
    expect(message).not.toContain(PASS_BAD);
    expect(message).not.toContain("Authentication failed");
    expect(exchange.stdout).not.toContain(PASS_BAD);
    expect(exchange.stderr).not.toContain(PASS_BAD);
  });

  it("refuses a host that is not iCloud before opening a socket", async () => {
    const before = traces.length;
    const missing = await speak([listRequest(1)], 1, {});
    expect(errorOf(missing, 1)).toContain("app-specific password");
    expect(traces.length).toBe(before);
    const wrongHost = await speak([listRequest(1)], 1, {
      ICLOUD_APPLE_ID: "ada@example.com",
      ICLOUD_APP_PASSWORD: PASS_A,
      ICLOUD_IMAP_HOST: "imap.example.com",
    });
    expect(errorOf(wrongHost, 1)).toContain("imap.mail.me.com");
    expect(wrongHost.stdout).not.toContain(PASS_A);
    expect(traces.length).toBe(before);
    const wrongPort = await speak([listRequest(1)], 1, {
      ICLOUD_APPLE_ID: "ada@example.com",
      ICLOUD_APP_PASSWORD: PASS_A,
      ICLOUD_IMAP_PORT: "2525",
    });
    expect(errorOf(wrongPort, 1)).toContain("imap.mail.me.com");
    expect(traces.length).toBe(before);
  });

  it("sends a non-ascii password as a literal and still does not print it", async () => {
    const exchange = await speak([listRequest(1)], 1, {
      ...loopback(),
      ICLOUD_APPLE_ID: "uni@example.com",
      ICLOUD_APP_PASSWORD: PASS_UNI,
    });
    expect(toolsOf(exchange, 1)).toHaveLength(3);
    expect(exchange.stdout).not.toContain(PASS_UNI);
    expect(exchange.stderr).not.toContain(PASS_UNI);
    const trace = traces.find((item) => item.user === "uni@example.com" && item.accepted);
    if (trace === undefined) throw new Error("the unicode account did not log in");
    expect(JSON.stringify(trace)).not.toContain(PASS_UNI);
  });

  it("keeps two labels on separate seals and leaves one when the other is removed", async () => {
    const dataDir = tempDir();
    const db = open();
    installPlugin(db, dataDir, { key: "k-icloud-1", catalog: "icloud-mail" }, NOW, ACTOR);
    const secrets = memorySecrets();
    await addConnection(db, secrets, connection("icloud-ada", "personal", "ada@example.com", PASS_A), NOW);
    await addConnection(db, secrets, connection("icloud-bob", "work", "bob@example.com", PASS_B), NOW);
    const mcp = createMcpClient({ dataDir, env: { ...process.env, ...loopback() } });
    clients.push(mcp);
    expect(await testConnection(db, secrets, mcp, "icloud-ada", NOW)).toEqual({ outcome: "ok", tools: 3 });
    expect(await testConnection(db, secrets, mcp, "icloud-bob", NOW)).toEqual({ outcome: "ok", tools: 3 });
    const ada = readConnection(db, "icloud-ada");
    const bob = readConnection(db, "icloud-bob");
    expect(ada?.tools.every((tool) => tool.effect === "read")).toBe(true);
    expect(bob?.tools.every((tool) => tool.effect === "read")).toBe(true);
    expect(ada?.settings).toEqual([{ field: "apple-id", value: "ada@example.com" }]);
    expect(JSON.stringify(ada)).not.toContain(PASS_A);
    const sealA = await secrets.get("connection/icloud-ada");
    const sealB = await secrets.get("connection/icloud-bob");
    expect(sealA).toContain(PASS_A);
    expect(sealA).not.toContain(PASS_B);
    expect(sealA).not.toContain("ada@example.com");
    expect(sealB).toContain(PASS_B);
    expect(sealB).not.toContain(PASS_A);
    const adaMail = await callConnection(db, secrets, mcp, "icloud-ada", "icloud_list_messages", { unread: true }, NOW);
    const bobMail = await callConnection(db, secrets, mcp, "icloud-bob", "icloud_get_message", { uid: 3 }, NOW);
    expect(subjects(adaMail)).toEqual(["Plan for Monday"]);
    const bobBody = bodyOf(bobMail);
    expect(bobBody.subject).toBe("Bob only");
    expect(bobBody.text).toContain("Hello from Bob");
    expect(bobBody.attachments).toEqual(["budget.csv"]);
    expect(JSON.stringify(bobBody)).not.toContain("item,cost");
    expect(readConnector(db, "icloud-mail")?.defaultConnection).toBe("icloud-ada");
    await removeConnection(db, secrets, "icloud-ada", NOW, mcp);
    expect(await secrets.get("connection/icloud-ada")).toBeNull();
    expect(await secrets.get("connection/icloud-bob")).toContain(PASS_B);
    expect(readConnector(db, "icloud-mail")?.defaultConnection).toBe("icloud-bob");
    expect(readConnection(db, "icloud-ada")).toBeNull();
    const again = await callConnection(db, secrets, mcp, "icloud-bob", "icloud_list_messages", {}, NOW);
    expect(subjects(again)).toEqual(["Bob only"]);
    const fresh = createMcpClient({ dataDir, env: { ...process.env, ...loopback() } });
    clients.push(fresh);
    expect(await testConnection(db, secrets, fresh, "icloud-bob", NOW)).toEqual({ outcome: "ok", tools: 3 });
    const connector = listConnectors(db).connectors.find((item) => item.id === "icloud-mail");
    expect(connector?.connections.map((item) => item.label)).toEqual(["work"]);
  });
});

function adaEnv(): Record<string, string> {
  return { ...loopback(), ICLOUD_APPLE_ID: "ada@example.com", ICLOUD_APP_PASSWORD: PASS_A };
}

function loopback(): Record<string, string> {
  return { ICLOUD_IMAP_HOST: "127.0.0.1", ICLOUD_IMAP_PORT: String(imapPort) };
}

function connection(id: string, label: string, email: string, password: string) {
  return {
    id,
    connector: "icloud-mail",
    label,
    fields: [
      { field: "apple-id", value: email },
      { field: "app-password", value: password },
    ],
  };
}

function subjects(result: Awaited<ReturnType<typeof callConnection>>): string[] {
  const body = bodyOf(result) as { messages?: { subject: string }[] };
  return (body.messages ?? []).map((message) => message.subject);
}

function bodyOf(result: Awaited<ReturnType<typeof callConnection>>): { subject: string; text: string; attachments: string[]; messages?: { subject: string }[] } {
  if (!result.ok) throw new Error(`call failed: ${result.message}`);
  const text = textOf(result.result);
  return JSON.parse(text) as { subject: string; text: string; attachments: string[] };
}

function textOf(result: unknown): string {
  if (typeof result !== "object" || result === null) throw new Error("no result");
  const content = (result as { content?: { text?: string }[] }).content;
  const text = content?.[0]?.text;
  if (typeof text !== "string") throw new Error("the tool returned no text");
  return text;
}

function listRequest(id: number): Record<string, unknown> {
  return { jsonrpc: "2.0", id, method: "tools/list" };
}

function callRequest(id: number, name: string, args: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } };
}

function toolsOf(exchange: Exchange, id: number): { name: string }[] {
  const result = replyOf(exchange, id).result as { tools?: { name: string }[] } | undefined;
  if (result?.tools === undefined) throw new Error("the bridge announced no tools");
  return result.tools;
}

function jsonOf(exchange: Exchange, id: number): unknown {
  const result = resultOf(exchange, id);
  expect(result.isError).not.toBe(true);
  const text = result.content?.[0]?.text;
  if (typeof text !== "string") throw new Error("the tool returned no text");
  return JSON.parse(text) as unknown;
}

function resultOf(exchange: Exchange, id: number): { isError?: boolean; content?: { text?: string }[] } {
  const result = replyOf(exchange, id).result as { isError?: boolean; content?: { text?: string }[] } | undefined;
  if (result === undefined) throw new Error(`no result for ${String(id)}: ${JSON.stringify(replyOf(exchange, id).error ?? null)}`);
  return result;
}

function errorOf(exchange: Exchange, id: number): string {
  const error = replyOf(exchange, id).error as { message?: string } | undefined;
  if (typeof error?.message !== "string") throw new Error("the bridge returned no error");
  return error.message;
}

function replyOf(exchange: Exchange, id: number): Record<string, unknown> {
  const reply = exchange.replies.find((item) => item.id === id);
  if (reply === undefined) throw new Error(`missing reply ${String(id)}`);
  return reply;
}

interface Exchange {
  readonly replies: readonly Record<string, unknown>[];
  readonly stdout: string;
  readonly stderr: string;
}

function bridgeScript(): string {
  const root = shippedCatalogRoot();
  if (root === null) throw new Error("shipped catalog missing");
  return join(root, "icloud-mail", "server", "icloud-mail.mjs");
}

function speak(messages: readonly Record<string, unknown>[], expected: number, env: Readonly<Record<string, string>>): Promise<Exchange> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bridgeScript()], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const seen: Record<string, unknown>[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`the bridge did not answer within 20s: ${stderr}`));
    }, 20_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      let index = stdout.indexOf("\n");
      while (index >= 0) {
        const line = stdout.slice(0, index).trim();
        stdout = stdout.slice(index + 1);
        index = stdout.indexOf("\n");
        if (line.length === 0) continue;
        try {
          seen.push(JSON.parse(line) as Record<string, unknown>);
        } catch {
          continue;
        }
        if (seen.length >= expected) child.stdin.end();
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (seen.length < expected) {
        reject(new Error(`the bridge answered ${String(seen.length)} of ${String(expected)} requests: ${stderr}`));
        return;
      }
      resolve({ replies: seen, stdout: stdout + JSON.stringify(seen), stderr });
    });
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

function seedAccounts(): void {
  const subject = Buffer.from("Plan for Monday", "utf8").toString("base64");
  const bytes = Buffer.from(BYTE_CANARY, "utf8").toString("base64");
  const adaRecent = [
    "Date: Mon, 02 Nov 2026 15:04:05 +0000",
    "From: Ada Example <ada@example.com>",
    `Subject: =?utf-8?B?${subject}?=`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="BOUND"',
    "",
    "--BOUND",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "A note about caf=C3=A9.",
    "",
    "--BOUND",
    'Content-Type: application/pdf; name="notes.pdf"',
    'Content-Disposition: attachment; filename="notes.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    bytes,
    "",
    "--BOUND--",
    "",
  ].join("\r\n");
  const adaOld = [
    "Date: Thu, 01 Oct 2026 12:00:00 +0000",
    "From: Ada Example <ada@example.com>",
    "Subject: Old note",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Older.",
    "",
  ].join("\r\n");
  const bob = [
    "Date: Tue, 03 Nov 2026 08:00:00 +0000",
    "From: Bob Example <bob@example.com>",
    "Subject: Bob only",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="B"',
    "",
    "--B",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<p>Hello from Bob</p>",
    "",
    "--B",
    'Content-Type: text/csv; name="budget.csv"',
    'Content-Disposition: attachment; filename="budget.csv"',
    "",
    "item,cost",
    "",
    "--B--",
    "",
  ].join("\r\n");
  accounts.set("ada@example.com", {
    password: PASS_A,
    mailboxes: new Map([
      ["INBOX", [
        { uid: 4, flags: ["\\Seen"], raw: adaOld, iso: "2026-10-01" },
        { uid: 10, flags: [], raw: adaRecent, iso: "2026-11-02" },
      ]],
      ["Sent Messages", []],
      ["Archive &- More", []],
    ]),
  });
  accounts.set("bob@example.com", {
    password: PASS_B,
    mailboxes: new Map([["INBOX", [{ uid: 3, flags: [], raw: bob, iso: "2026-11-03" }]]]),
  });
  accounts.set("uni@example.com", {
    password: PASS_UNI,
    mailboxes: new Map([["INBOX", []]]),
  });
  accounts.set("empty@example.com", {
    password: PASS_A,
    mailboxes: new Map([["Sent Messages", []]]),
  });
}

function attachImap(socket: tls.TLSSocket): void {
  const trace: Trace = { verbs: [], fetches: [], examined: [], user: null, accepted: false };
  traces.push(trace);
  let buf = Buffer.alloc(0);
  let acc = "";
  let need: number | null = null;
  let account: { password: string; mailboxes: Map<string, FixtureMessage[]> } | null = null;
  let open: { name: string; messages: FixtureMessage[] } | null = null;
  socket.write("* OK IMAP4 ready\r\n");
  socket.on("data", (chunk: Buffer | string) => {
    const piece = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    buf = Buffer.concat([buf, piece]);
    try {
      pump();
    } catch {
      socket.destroy();
    }
  });
  socket.on("error", () => undefined);

  function pump(): void {
    let more = true;
    while (more) {
      if (need !== null) {
        if (buf.length < need) {
          more = false;
          continue;
        }
        acc += buf.subarray(0, need).toString("latin1");
        buf = buf.subarray(need);
        need = null;
        continue;
      }
      const crlf = buf.indexOf("\r\n");
      if (crlf < 0) {
        more = false;
        continue;
      }
      const segment = buf.subarray(0, crlf).toString("latin1");
      buf = buf.subarray(crlf + 2);
      const literal = /\{(\d+)\}$/.exec(segment);
      if (literal !== null) {
        acc += `${segment}\r\n`;
        socket.write("+ go\r\n");
        need = Number(literal[1]);
        continue;
      }
      acc += segment;
      const line = acc;
      acc = "";
      if (line.length > 0) handleLine(line);
    }
  }

  function handleLine(line: string): void {
    const tokens = tokenize(line);
    const tag = tokens[0] ?? "*";
    const verb = (tokens[1] ?? "").toUpperCase();
    const args = tokens.slice(2);
    if (verb === "UID") {
      const sub = (args[0] ?? "").toUpperCase();
      if (sub === "STORE") {
        trace.verbs.push("UID STORE");
        socket.write(`${tag} NO read only\r\n`);
        return;
      }
      trace.verbs.push(`UID ${sub}`);
      if (account === null || open === null) {
        socket.write(`${tag} NO not selected\r\n`);
        return;
      }
      if (sub === "SEARCH") {
        const uids = open.messages.filter((message) => matches(message, args.slice(1))).map((message) => message.uid).sort((left, right) => left - right);
        socket.write(`* SEARCH${uids.length === 0 ? "" : ` ${uids.join(" ")}`}\r\n`);
        socket.write(`${tag} OK SEARCH completed\r\n`);
        return;
      }
      if (sub === "FETCH") {
        const item = args.slice(2).join(" ");
        trace.fetches.push(item);
        if (!item.includes("BODY.PEEK")) {
          socket.write(`${tag} NO read only\r\n`);
          return;
        }
        const wanted = new Set((args[1] ?? "").split(",").map((uid) => Number(uid)));
        const messages = open.messages.filter((message) => wanted.has(message.uid)).sort((left, right) => left.uid - right.uid);
        const header = item.includes("HEADER.FIELDS");
        messages.forEach((message, index) => {
          const body = header ? headerFields(message.raw) : message.raw;
          const flags = message.flags.join(" ");
          const section = header ? "BODY[HEADER.FIELDS (DATE FROM SUBJECT)]" : "BODY[]";
          socket.write(`* ${String(index + 1)} FETCH (UID ${String(message.uid)} FLAGS (${flags}) ${section} {${String(Buffer.byteLength(body))}}\r\n`);
          socket.write(body);
          socket.write(")\r\n");
        });
        socket.write(`${tag} OK FETCH completed\r\n`);
        return;
      }
      socket.write(`${tag} BAD unsupported\r\n`);
      return;
    }
    trace.verbs.push(verb);
    if (verb === "LOGIN") {
      const email = args[0] ?? "";
      const password = args[1] ?? "";
      trace.user = email;
      const found = accounts.get(email) ?? null;
      if (found !== null && password === found.password) {
        account = found;
        trace.accepted = true;
        socket.write(`${tag} OK LOGIN completed\r\n`);
        return;
      }
      socket.write(`${tag} NO [AUTHENTICATIONFAILED] Authentication failed\r\n`);
      return;
    }
    if (verb === "LOGOUT") {
      socket.write("* BYE\r\n");
      socket.write(`${tag} OK LOGOUT completed\r\n`);
      socket.end();
      return;
    }
    if (verb === "LIST") {
      if (account === null) {
        socket.write(`${tag} NO not logged in\r\n`);
        return;
      }
      const pattern = args[1] ?? "";
      const names = [...account.mailboxes.keys()];
      const matched = pattern === "*" ? names : names.filter((name) => name.toUpperCase() === pattern.toUpperCase());
      for (const name of matched) socket.write(`* LIST (\\HasNoChildren) "/" ${quoteImap(name)}\r\n`);
      socket.write(`${tag} OK LIST completed\r\n`);
      return;
    }
    if (verb === "EXAMINE") {
      const name = args[0] ?? "";
      trace.examined.push(name);
      const messages = account?.mailboxes.get(name);
      if (messages === undefined) {
        socket.write(`${tag} NO no such mailbox\r\n`);
        return;
      }
      open = { name, messages };
      socket.write(`* ${String(messages.length)} EXISTS\r\n`);
      socket.write(`${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
      return;
    }
    if (verb === "SELECT" || verb === "STORE" || verb === "APPEND" || verb === "EXPUNGE" || verb === "COPY" || verb === "MOVE") {
      socket.write(`${tag} NO read only\r\n`);
      return;
    }
    socket.write(`${tag} BAD unsupported\r\n`);
  }
}

function matches(message: FixtureMessage, criteria: readonly string[]): boolean {
  for (let index = 0; index < criteria.length; index += 1) {
    const key = criteria[index]?.toUpperCase();
    if (key === "UNSEEN") {
      if (message.flags.some((flag) => flag.toLowerCase() === "\\seen")) return false;
      continue;
    }
    if (key === "SINCE") {
      const spec = criteria[index + 1];
      index += 1;
      if (spec === undefined || message.iso < imapIso(spec)) return false;
      continue;
    }
    return false;
  }
  return true;
}

function imapIso(spec: string): string {
  const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(spec);
  const months: Readonly<Record<string, string>> = {
    Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06",
    Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12",
  };
  const day = match?.[1];
  const month = match?.[2];
  const year = match?.[3];
  if (day === undefined || month === undefined || year === undefined) return "9999-99-99";
  return `${year}-${months[month] ?? "99"}-${day}`;
}

function headerFields(raw: string): string {
  const end = raw.indexOf("\r\n\r\n");
  const head = end < 0 ? raw : raw.slice(0, end);
  const lines = head.split("\r\n").filter((line) => /^(date|from|subject):/i.test(line));
  return `${lines.join("\r\n")}\r\n\r\n`;
}

function quoteImap(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function tokenize(line: string): string[] {
  const tokens: string[] = [];
  let index = 0;
  while (index < line.length) {
    while (line[index] === " ") index += 1;
    if (index >= line.length) break;
    if (line[index] === "\"") {
      let out = "";
      index += 1;
      while (index < line.length && line[index] !== "\"") {
        if (line[index] === "\\") index += 1;
        out += line[index] ?? "";
        index += 1;
      }
      index += 1;
      tokens.push(out);
      continue;
    }
    if (line[index] === "{") {
      const match = /^\{(\d+)\}\r\n/.exec(line.slice(index));
      if (match === null) break;
      const size = Number(match[1]);
      const start = index + match[0].length;
      tokens.push(Buffer.from(line.slice(start, start + size), "latin1").toString("utf8"));
      index = start + size;
      continue;
    }
    if (line[index] === "(") {
      let depth = 0;
      let cursor = index;
      for (; cursor < line.length; cursor += 1) {
        if (line[cursor] === "(") depth += 1;
        else if (line[cursor] === ")") {
          depth -= 1;
          if (depth === 0) {
            cursor += 1;
            break;
          }
        }
      }
      tokens.push(line.slice(index, cursor));
      index = cursor;
      continue;
    }
    const atom = /^[^\s()]+/.exec(line.slice(index));
    if (atom === null) break;
    tokens.push(atom[0]);
    index += atom[0].length;
  }
  return tokens;
}

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  return db;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "maru-icloud-"));
  directories.push(dir);
  return dir;
}

function memorySecrets(): SecretStore {
  const values = new Map<string, string>();
  return {
    filePath: "memory",
    source: () => "unlock",
    locked: () => false,
    reason: () => "",
    put(id, value) {
      values.set(id, value);
      return Promise.resolve();
    },
    get: (id) => Promise.resolve(values.get(id) ?? null),
    delete(id) {
      values.delete(id);
      return Promise.resolve();
    },
    ids: () => Promise.resolve([...values.keys()]),
    unlock: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}
