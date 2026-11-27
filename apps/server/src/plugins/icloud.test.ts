import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import https from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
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
const PHOTO_CANARY = "CANARY-PHOTO-NOT-RETURNED";
const EFFECTS: Record<string, string> = {
  icloud_mail_list_mailboxes: "read",
  icloud_mail_list_messages: "read",
  icloud_mail_get_message: "read",
  icloud_calendar_list_calendars: "read",
  icloud_calendar_list_events: "read",
  icloud_calendar_get_event: "read",
  icloud_calendar_create_event: "write",
  icloud_calendar_update_event: "write",
  icloud_calendar_delete_event: "irreversible",
  icloud_reminders_list_lists: "read",
  icloud_reminders_list: "read",
  icloud_reminders_create: "write",
  icloud_reminders_complete: "write",
  icloud_contacts_search: "read",
  icloud_contacts_get: "read",
};
const TOOL_NAMES = Object.keys(EFFECTS);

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
let dav: https.Server | null = null;
let davPort = 0;
const davLog: DavRequest[] = [];
const davAccounts = new Map<string, DavAccount>();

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
  seedDav();
  dav = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    serveDav(request, response);
  });
  davPort = await listen(dav);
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
  if (dav !== null) {
    dav.closeAllConnections();
    await new Promise<void>((resolve) => {
      dav?.close(() => {
        resolve();
      });
    });
  }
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

describe("icloud catalog", () => {
  it("is a productivity key plugin and never asks for the Apple ID password", () => {
    const root = shippedCatalogRoot();
    if (root === null) throw new Error("shipped catalog missing");
    const entry = loadCatalog(root).find((item) => item.id === "icloud");
    if (entry === undefined) throw new Error("missing icloud");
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
    const skill = readFileSync(join(entry.dir, "skills", "icloud", "SKILL.md"), "utf8");
    expect(skill).toContain("https://appleid.apple.com");
    expect(skill).toContain("Sign-In and Security");
    expect(skill).toContain("App-Specific Passwords");
    expect(skill.toLowerCase()).toContain("never the apple id password");
    for (const text of [entry.description, skill, connector.guidelines]) {
      expect(text).toContain("iCloud Drive, Photos, and Notes have no public API");
    }
    expect(connector.guidelines).toContain("ask the user before creating or changing one with attendees");
    expect(Object.fromEntries(connector.toolRules.map((rule) => [rule.name, rule.effect]))).toEqual(EFFECTS);
  });
});

describe("icloud mail", () => {
  it("logs in, lists mail, and does not write or print the password", async () => {
    const before = traces.length;
    const exchange = await speak([
      listRequest(1),
      callRequest(2, "icloud_mail_list_mailboxes", {}),
      callRequest(3, "icloud_mail_list_messages", { since: "2026-11-01", limit: 1 }),
      callRequest(4, "icloud_mail_list_messages", { unread: true }),
      callRequest(5, "icloud_mail_get_message", { uid: 10 }),
      callRequest(6, "icloud_mail_list_messages", { mailbox: "Archive & More" }),
      callRequest(7, "icloud_mail_list_messages", { mark: "seen" }),
    ], 7, adaEnv());
    expect(exchange.stdout).not.toContain(PASS_A);
    expect(exchange.stderr).not.toContain(PASS_A);
    const names = toolsOf(exchange, 1).map((tool) => tool.name);
    expect(names).toEqual(TOOL_NAMES);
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
      ...davLoopback(),
    });
    expect(errorOf(wrongHost, 1)).toContain("imap.mail.me.com");
    expect(wrongHost.stdout).not.toContain(PASS_A);
    expect(traces.length).toBe(before);
    const wrongPort = await speak([listRequest(1)], 1, {
      ICLOUD_APPLE_ID: "ada@example.com",
      ICLOUD_APP_PASSWORD: PASS_A,
      ICLOUD_IMAP_PORT: "2525",
      ...davLoopback(),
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
    expect(toolsOf(exchange, 1)).toHaveLength(TOOL_NAMES.length);
    expect(exchange.stdout).not.toContain(PASS_UNI);
    expect(exchange.stderr).not.toContain(PASS_UNI);
    const trace = traces.find((item) => item.user === "uni@example.com" && item.accepted);
    if (trace === undefined) throw new Error("the unicode account did not log in");
    expect(JSON.stringify(trace)).not.toContain(PASS_UNI);
  });

  it("keeps two labels on separate seals and leaves one when the other is removed", async () => {
    const dataDir = tempDir();
    const db = open();
    installPlugin(db, dataDir, { key: "k-icloud-1", catalog: "icloud" }, NOW, ACTOR);
    const secrets = memorySecrets();
    await addConnection(db, secrets, connection("icloud-ada", "personal", "ada@example.com", PASS_A), NOW);
    await addConnection(db, secrets, connection("icloud-bob", "work", "bob@example.com", PASS_B), NOW);
    const mcp = createMcpClient({ dataDir, env: { ...process.env, ...loopback() } });
    clients.push(mcp);
    expect(await testConnection(db, secrets, mcp, "icloud-ada", NOW)).toEqual({ outcome: "ok", tools: TOOL_NAMES.length });
    expect(await testConnection(db, secrets, mcp, "icloud-bob", NOW)).toEqual({ outcome: "ok", tools: TOOL_NAMES.length });
    const ada = readConnection(db, "icloud-ada");
    const bob = readConnection(db, "icloud-bob");
    const effects = Object.fromEntries((ada?.tools ?? []).map((tool) => [tool.name, tool.effect]));
    expect(effects).toEqual(EFFECTS);
    expect(bob?.tools.map((tool) => tool.effect)).toEqual(ada?.tools.map((tool) => tool.effect));
    expect(ada?.settings).toEqual([{ field: "apple-id", value: "ada@example.com" }]);
    expect(JSON.stringify(ada)).not.toContain(PASS_A);
    const sealA = await secrets.get("connection/icloud-ada");
    const sealB = await secrets.get("connection/icloud-bob");
    expect(sealA).toContain(PASS_A);
    expect(sealA).not.toContain(PASS_B);
    expect(sealA).not.toContain("ada@example.com");
    expect(sealB).toContain(PASS_B);
    expect(sealB).not.toContain(PASS_A);
    const adaMail = await callConnection(db, secrets, mcp, "icloud-ada", "icloud_mail_list_messages", { unread: true }, NOW);
    const bobMail = await callConnection(db, secrets, mcp, "icloud-bob", "icloud_mail_get_message", { uid: 3 }, NOW);
    expect(subjects(adaMail)).toEqual(["Plan for Monday"]);
    const bobBody = bodyOf(bobMail);
    expect(bobBody.subject).toBe("Bob only");
    expect(bobBody.text).toContain("Hello from Bob");
    expect(bobBody.attachments).toEqual(["budget.csv"]);
    expect(JSON.stringify(bobBody)).not.toContain("item,cost");
    expect(readConnector(db, "icloud")?.defaultConnection).toBe("icloud-ada");
    await removeConnection(db, secrets, "icloud-ada", NOW, mcp);
    expect(await secrets.get("connection/icloud-ada")).toBeNull();
    expect(await secrets.get("connection/icloud-bob")).toContain(PASS_B);
    expect(readConnector(db, "icloud")?.defaultConnection).toBe("icloud-bob");
    expect(readConnection(db, "icloud-ada")).toBeNull();
    const again = await callConnection(db, secrets, mcp, "icloud-bob", "icloud_mail_list_messages", {}, NOW);
    expect(subjects(again)).toEqual(["Bob only"]);
    const fresh = createMcpClient({ dataDir, env: { ...process.env, ...loopback() } });
    clients.push(fresh);
    expect(await testConnection(db, secrets, fresh, "icloud-bob", NOW)).toEqual({ outcome: "ok", tools: TOOL_NAMES.length });
    const connector = listConnectors(db).connectors.find((item) => item.id === "icloud");
    expect(connector?.connections.map((item) => item.label)).toEqual(["work"]);
  });
});

describe("icloud calendar, reminders, and contacts", () => {
  it("names each service in the connection test and does not echo the password", async () => {
    const rejected = await speak([listRequest(1)], 1, { ...adaEnv(), ICLOUD_APP_PASSWORD: PASS_BAD });
    const message = errorOf(rejected, 1);
    expect(message).toContain("iCloud Mail, iCloud Calendar and Reminders, iCloud Contacts failed. The app-specific password was rejected.");
    expect(message).not.toContain(PASS_BAD);
    expect(message).not.toContain("Authentication failed");
    expect(rejected.stdout).not.toContain(PASS_BAD);
    const contactsOnly = await speak([listRequest(1)], 1, { ...loopback(), ICLOUD_APPLE_ID: "nocards@example.com", ICLOUD_APP_PASSWORD: PASS_A });
    const partial = errorOf(contactsOnly, 1);
    expect(partial).toContain("iCloud Contacts failed.");
    expect(partial).not.toContain("iCloud Mail");
    expect(partial).not.toContain("Calendar");
    expect(partial).not.toContain("server text");
  });

  it("refuses a DAV host that is not iCloud, before any request goes there", async () => {
    const before = davLog.length;
    const wrongUrl = await speak([listRequest(1)], 1, { ...adaEnv(), ICLOUD_CALDAV_URL: "https://caldav.example.com/" });
    const message = errorOf(wrongUrl, 1);
    expect(message).toContain("iCloud Calendar and Reminders failed. iCloud only connects to caldav.icloud.com.");
    expect(message).not.toContain("Contacts");
    expect(davLog.slice(before).every((entry) => entry.user === "ada@example.com")).toBe(true);
    const foreign = await speak([listRequest(1)], 1, { ...loopback(), ICLOUD_APPLE_ID: "eve@example.com", ICLOUD_APP_PASSWORD: PASS_A });
    expect(errorOf(foreign, 1)).toContain("iCloud Calendar and Reminders failed. iCloud pointed to a server that is not iCloud");
  });

  it("lists calendars and events in a range, searches, and reads one event", async () => {
    const before = davLog.length;
    const exchange = await speak([
      listRequest(1),
      callRequest(2, "icloud_calendar_list_calendars", {}),
      callRequest(3, "icloud_calendar_list_events", { from: "2026-11-29", to: "2026-12-31" }),
      callRequest(4, "icloud_calendar_list_events", { from: "2026-11-29", to: "2026-12-31", query: "busan" }),
      callRequest(5, "icloud_calendar_get_event", { id: "home/standup.ics" }),
      callRequest(6, "icloud_calendar_get_event", { id: "work/review.ics" }),
      callRequest(7, "icloud_calendar_get_event", { id: "../../other/secret.ics" }),
      callRequest(8, "icloud_calendar_list_events", { calendar: "tasks" }),
      callRequest(9, "icloud_calendar_list_events", { from: "2026-12-31", to: "2026-12-01" }),
    ], 9, adaEnv());
    expect(toolsOf(exchange, 1).map((tool) => tool.name)).toEqual(TOOL_NAMES);
    const calendars = jsonOf(exchange, 2) as { calendars: { id: string; name: string }[] };
    expect(calendars.calendars).toEqual([
      { id: "home/", name: "Home", color: "#FF2968" },
      { id: "work/", name: "Work" },
    ]);
    const events = jsonOf(exchange, 3) as { events: { id: string; title: string; start: string; allDay: boolean }[] };
    expect(events.events.map((event) => event.title)).toEqual(["Standup", "Design review", "Trip to Busan"]);
    expect(events.events[0]).toMatchObject({ id: "home/standup.ics", start: "2026-11-30T01:00:00.000Z", allDay: false });
    expect(events.events[2]).toMatchObject({ start: "2026-12-05", allDay: true });
    const searched = jsonOf(exchange, 4) as { events: { title: string }[] };
    expect(searched.events.map((event) => event.title)).toEqual(["Trip to Busan"]);
    const standup = jsonOf(exchange, 5) as { title: string; description: string; location: string; end: string };
    expect(standup).toMatchObject({ title: "Standup", description: "Daily sync, short", location: "Room 1", end: "2026-11-30T01:30:00.000Z" });
    const review = jsonOf(exchange, 6) as { start: string; attendees: { email: string; status: string }[]; organizer: { email: string } };
    expect(review.start).toBe("2026-12-01T05:00:00.000Z");
    expect(review.organizer.email).toBe("ada@example.com");
    expect(review.attendees).toEqual([{ email: "grace@example.com", name: "Grace", status: "ACCEPTED" }]);
    expect(resultOf(exchange, 7).isError).toBe(true);
    expect(resultOf(exchange, 7).content?.[0]?.text).toContain("not given by this connector");
    expect(resultOf(exchange, 8).isError).toBe(true);
    expect(resultOf(exchange, 9).content?.[0]?.text).toContain("to must be after from");
    const seen = davLog.slice(before);
    expect(seen.some((entry) => entry.path.includes("other"))).toBe(false);
    const reports = seen.filter((entry) => entry.method === "REPORT" && entry.path.endsWith("/calendars/home/"));
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.every((entry) => entry.body.includes("expand") && entry.body.includes('start="20261129T000000Z"'))).toBe(true);
    expect(seen.every((entry) => ["PROPFIND", "REPORT", "GET"].includes(entry.method))).toBe(true);
  });

  it("creates, changes, and deletes an event with If-Match, and keeps unknown properties", async () => {
    const before = davLog.length;
    const exchange = await speak([
      callRequest(1, "icloud_calendar_create_event", {
        calendar: "home",
        title: "Lunch; with Grace",
        start: "2026-11-30T09:00:00+09:00",
        end: "2026-11-30T10:00:00+09:00",
        attendees: ["grace@example.com"],
      }),
      callRequest(2, "icloud_calendar_update_event", { id: "work/dinner.ics", title: "Dinner moved", start: "2027-01-10T11:00:00Z", end: "2027-01-10T12:00:00Z" }),
      callRequest(3, "icloud_calendar_update_event", { id: "work/locked.ics", title: "Stale" }),
      callRequest(4, "icloud_calendar_create_event", { calendar: "home", title: "Backwards", start: "2026-12-02T10:00:00Z", end: "2026-12-02T09:00:00Z" }),
      callRequest(5, "icloud_calendar_create_event", { calendar: "home", title: "Floating", start: "2026-12-02T10:00:00" }),
      callRequest(6, "icloud_calendar_create_event", { calendar: "home", title: "Holiday", start: "2026-12-24" }),
      callRequest(7, "icloud_calendar_create_event", { calendar: "home", title: "Bad", start: "2026-12-24", attendees: ["not an email"] }),
    ], 7, adaEnv());
    const created = jsonOf(exchange, 1) as { id: string; uid: string; start: string; end: string };
    expect(created.id).toMatch(/^home\/[0-9A-F-]+\.ics$/);
    expect(created.start).toBe("2026-11-30T00:00:00.000Z");
    const home = davAccount("ada@example.com").calendars.get("home");
    const stored = home?.objects.get(created.id.slice("home/".length));
    if (stored === undefined) throw new Error("the event was not stored");
    const data = unfold(stored.data);
    expect(data).toContain("SUMMARY:Lunch\\; with Grace");
    expect(data.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(data).toContain("DTSTART:20261130T000000Z");
    expect(data).toContain("ORGANIZER:mailto:ada@example.com");
    expect(data).toContain("ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:grace@example.com");
    const createPut = davLog.slice(before).find((entry) => entry.method === "PUT" && entry.path.endsWith(created.id));
    expect(createPut?.headers["if-none-match"]).toBe("*");
    expect(createPut?.headers["content-type"]).toContain("text/calendar");
    const updated = jsonOf(exchange, 2) as { title: string; start: string };
    expect(updated).toMatchObject({ title: "Dinner moved", start: "2027-01-10T11:00:00.000Z" });
    const dinner = davAccount("ada@example.com").calendars.get("work")?.objects.get("dinner.ics");
    expect(dinner?.data.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(dinner?.data).toContain("X-MARU-TEST:keep me");
    expect(dinner?.data).toContain("SEQUENCE:3");
    expect(dinner?.data).toContain("LOCATION:Old place");
    const updatePut = davLog.slice(before).find((entry) => entry.method === "PUT" && entry.path.endsWith("/dinner.ics"));
    expect(updatePut?.headers["if-match"]).toBe('"dinner-1"');
    expect(resultOf(exchange, 3).content?.[0]?.text).toContain("changed on iCloud after it was read");
    expect(resultOf(exchange, 4).content?.[0]?.text).toContain("end must be after start");
    expect(resultOf(exchange, 5).content?.[0]?.text).toContain("with Z or an offset");
    const holiday = jsonOf(exchange, 6) as { start: string; end: string };
    expect(holiday).toMatchObject({ start: "2026-12-24", end: "2026-12-25" });
    expect(resultOf(exchange, 7).content?.[0]?.text).toContain("each attendee must be an email address");

    const removal = await speak([
      callRequest(1, "icloud_calendar_delete_event", { id: created.id }),
      callRequest(2, "icloud_calendar_delete_event", { id: created.id }),
    ], 2, adaEnv());
    expect(jsonOf(removal, 1)).toMatchObject({ deleted: created.id, title: "Lunch; with Grace" });
    expect(home?.objects.has(created.id.slice("home/".length))).toBe(false);
    expect(resultOf(removal, 2).content?.[0]?.text).toContain("no entry with that id");
  });

  it("lists reminder lists and reminders, creates one, and marks one done", async () => {
    const exchange = await speak([
      callRequest(1, "icloud_reminders_list_lists", {}),
      callRequest(2, "icloud_reminders_list", {}),
      callRequest(3, "icloud_reminders_list", { status: "completed" }),
      callRequest(4, "icloud_reminders_create", { list: "tasks/", title: "Call Bob", due: "2026-12-01", priority: 1, notes: "About the budget" }),
      callRequest(5, "icloud_reminders_complete", { id: "tasks/milk.ics" }),
      callRequest(6, "icloud_reminders_list", { status: "all" }),
      callRequest(7, "icloud_reminders_create", { list: "home", title: "Wrong list" }),
    ], 7, adaEnv());
    expect(jsonOf(exchange, 1)).toEqual({ lists: [{ id: "tasks/", name: "Groceries" }] });
    const open = jsonOf(exchange, 2) as { reminders: { id: string; title: string; due: string; completed: boolean }[] };
    expect(open.reminders).toEqual([
      { id: "tasks/milk.ics", list: "tasks/", uid: "milk-1", title: "Buy milk", due: "2026-11-30", completed: false },
    ]);
    const done = jsonOf(exchange, 3) as { reminders: { title: string; completed: boolean; completedAt: string }[] };
    expect(done.reminders.map((item) => item.title)).toEqual(["Bread"]);
    expect(done.reminders[0]?.completedAt).toBe("2026-11-20T10:00:00.000Z");
    const created = jsonOf(exchange, 4) as { id: string; title: string; due: string; priority: number; notes: string };
    expect(created).toMatchObject({ title: "Call Bob", due: "2026-12-01", priority: 1, notes: "About the budget", completed: false });
    const tasks = davAccount("ada@example.com").calendars.get("tasks");
    const stored = tasks?.objects.get(created.id.slice("tasks/".length));
    expect(stored?.data).toContain("BEGIN:VTODO");
    expect(stored?.data).toContain("STATUS:NEEDS-ACTION");
    expect(stored?.data).toContain("DUE;VALUE=DATE:20261201");
    expect(jsonOf(exchange, 5)).toMatchObject({ id: "tasks/milk.ics", completed: true });
    const milk = tasks?.objects.get("milk.ics");
    expect(milk?.data).toContain("STATUS:COMPLETED");
    expect(milk?.data).toContain("PERCENT-COMPLETE:100");
    expect(milk?.data).toMatch(/COMPLETED:\d{8}T\d{6}Z/);
    const all = jsonOf(exchange, 6) as { reminders: { title: string; completed: boolean }[] };
    expect(all.reminders.map((item) => [item.title, item.completed])).toEqual([
      ["Buy milk", true],
      ["Call Bob", false],
      ["Bread", true],
    ]);
    expect(resultOf(exchange, 7).content?.[0]?.text).toContain("not given by this connector");
  });

  it("searches and reads contacts without returning the photo, and never writes", async () => {
    const before = davLog.length;
    const exchange = await speak([
      callRequest(1, "icloud_contacts_search", { query: "grace" }),
      callRequest(2, "icloud_contacts_search", { query: "555-0100" }),
      callRequest(3, "icloud_contacts_search", { query: "nobody" }),
      callRequest(4, "icloud_contacts_get", { id: "card/grace.vcf" }),
      callRequest(5, "icloud_contacts_search", { query: "" }),
    ], 5, adaEnv());
    const byName = jsonOf(exchange, 1) as { contacts: { id: string; name: string }[] };
    expect(byName.contacts.map((item) => [item.id, item.name])).toEqual([["card/grace.vcf", "Grace Hopper"]]);
    const byPhone = jsonOf(exchange, 2) as { contacts: { name: string }[] };
    expect(byPhone.contacts.map((item) => item.name)).toEqual(["Grace Hopper"]);
    expect((jsonOf(exchange, 3) as { contacts: unknown[] }).contacts).toEqual([]);
    const grace = jsonOf(exchange, 4) as Record<string, unknown>;
    expect(grace).toMatchObject({
      name: "Grace Hopper",
      emails: [{ value: "grace@example.com", type: "work" }],
      phones: [{ value: "+1 555 0100", type: "cell" }],
      organization: "Navy",
      birthday: "1906-12-09",
      addresses: [{ value: "1 Example Road, Arlington, USA", type: "home" }],
      note: "Wrote, the first compiler",
    });
    expect(JSON.stringify(exchange.replies)).not.toContain(PHOTO_CANARY);
    expect(JSON.stringify(exchange.replies)).not.toContain(Buffer.from(PHOTO_CANARY).toString("base64"));
    expect(resultOf(exchange, 5).content?.[0]?.text).toContain("query");
    const seen = davLog.slice(before);
    expect(seen.every((entry) => ["PROPFIND", "REPORT", "GET"].includes(entry.method))).toBe(true);
    const query = seen.find((entry) => entry.method === "REPORT");
    expect(query?.body).toContain('<a:prop-filter name="EMAIL"><a:text-match collation="i;unicode-casemap" match-type="contains">grace</a:text-match>');
  });
});

function adaEnv(): Record<string, string> {
  return { ...loopback(), ICLOUD_APPLE_ID: "ada@example.com", ICLOUD_APP_PASSWORD: PASS_A };
}

function loopback(): Record<string, string> {
  return { ICLOUD_IMAP_HOST: "127.0.0.1", ICLOUD_IMAP_PORT: String(imapPort), ...davLoopback() };
}

function davLoopback(): Record<string, string> {
  const base = `https://127.0.0.1:${String(davPort)}/`;
  return { ICLOUD_CALDAV_URL: base, ICLOUD_CARDDAV_URL: base };
}

function connection(id: string, label: string, email: string, password: string) {
  return {
    id,
    connector: "icloud",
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
  return join(root, "icloud", "server", "icloud.mjs");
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
  for (const user of ["nocards@example.com", "eve@example.com"]) {
    accounts.set(user, { password: PASS_A, mailboxes: new Map([["INBOX", []]]) });
  }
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

interface DavRequest {
  readonly user: string | null;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

interface DavObject {
  etag: string;
  data: string;
  readonly servedEtag?: string;
}

interface DavCollection {
  readonly name: string;
  readonly component: "VEVENT" | "VTODO";
  readonly color?: string;
  readonly objects: Map<string, DavObject>;
}

interface DavAccount {
  readonly slug: string;
  readonly calendars: Map<string, DavCollection>;
  readonly cards: Map<string, DavObject>;
}

let etagCounter = 0;

function davAccount(user: string): DavAccount {
  const account = davAccounts.get(user);
  if (account === undefined) throw new Error(`no DAV account ${user}`);
  return account;
}

function ics(component: string, lines: readonly string[]): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//Fixture//EN", `BEGIN:${component}`, ...lines, `END:${component}`, "END:VCALENDAR", ""].join("\r\n");
}

function davObject(data: string, etag?: string, servedEtag?: string): DavObject {
  etagCounter += 1;
  return { etag: etag ?? `"e${String(etagCounter)}"`, data, ...(servedEtag === undefined ? {} : { servedEtag }) };
}

function seedDav(): void {
  let index = 0;
  for (const user of accounts.keys()) {
    index += 1;
    davAccounts.set(user, { slug: `u${String(index)}`, calendars: new Map(), cards: new Map() });
  }
  const ada = davAccount("ada@example.com");
  ada.calendars.set("home", {
    name: "Home",
    component: "VEVENT",
    color: "#FF2968",
    objects: new Map([
      ["standup.ics", davObject(ics("VEVENT", ["UID:standup-1", "SUMMARY:Standup", "DTSTART:20261130T010000Z", "DTEND:20261130T013000Z", "LOCATION:Room 1", "DESCRIPTION:Daily sync\\, short"]))],
      ["trip.ics", davObject(ics("VEVENT", ["UID:trip-1", "SUMMARY:Trip to Busan", "DTSTART;VALUE=DATE:20261205", "DTEND;VALUE=DATE:20261206"]))],
      ["old.ics", davObject(ics("VEVENT", ["UID:old-1", "SUMMARY:Old meeting", "DTSTART:20261001T010000Z", "DTEND:20261001T020000Z"]))],
      ["cancelled.ics", davObject(ics("VEVENT", ["UID:cancelled-1", "SUMMARY:Cancelled", "STATUS:CANCELLED", "DTSTART:20261202T010000Z", "DTEND:20261202T020000Z"]))],
    ]),
  });
  ada.calendars.set("work", {
    name: "Work",
    component: "VEVENT",
    objects: new Map([
      ["review.ics", davObject(ics("VEVENT", [
        "UID:review-1",
        "SUMMARY:Design review",
        "DTSTART;TZID=Asia/Seoul:20261201T140000",
        "DTEND;TZID=Asia/Seoul:20261201T150000",
        "ORGANIZER;CN=Ada:mailto:ada@example.com",
        "ATTENDEE;CN=Grace;PARTSTAT=ACCEPTED:mailto:grace@example.com",
      ]))],
      ["dinner.ics", davObject(ics("VEVENT", [
        "UID:dinner-1",
        "SUMMARY:Dinner",
        "SEQUENCE:2",
        "DTSTART:20270110T100000Z",
        "DTEND:20270110T110000Z",
        "LOCATION:Old place",
        "X-MARU-TEST:keep me",
      ]), '"dinner-1"')],
      ["locked.ics", davObject(ics("VEVENT", ["UID:locked-1", "SUMMARY:Locked", "DTSTART:20270201T100000Z", "DTEND:20270201T110000Z"]), '"locked-new"', '"locked-old"')],
    ]),
  });
  ada.calendars.set("tasks", {
    name: "Groceries",
    component: "VTODO",
    objects: new Map([
      ["milk.ics", davObject(ics("VTODO", ["UID:milk-1", "SUMMARY:Buy milk", "STATUS:NEEDS-ACTION", "DUE;VALUE=DATE:20261130"]))],
      ["bread.ics", davObject(ics("VTODO", ["UID:bread-1", "SUMMARY:Bread", "STATUS:COMPLETED", "COMPLETED:20261120T100000Z"]))],
    ]),
  });
  const photo = Buffer.from(PHOTO_CANARY).toString("base64");
  ada.cards.set("grace.vcf", davObject([
    "BEGIN:VCARD",
    "VERSION:3.0",
    "UID:grace-1",
    "N:Hopper;Grace;;;",
    "FN:Grace Hopper",
    "item1.EMAIL;TYPE=INTERNET,WORK:grace@example.com",
    "TEL;TYPE=CELL;TYPE=VOICE:+1 555 0100",
    "ORG:Navy;",
    "BDAY:1906-12-09",
    "ADR;TYPE=HOME:;;1 Example Road;Arlington;;;USA",
    "NOTE:Wrote\\, the first compiler",
    `PHOTO;ENCODING=b;TYPE=JPEG:${photo}`,
    "END:VCARD",
    "",
  ].join("\r\n")));
  ada.cards.set("alan.vcf", davObject(["BEGIN:VCARD", "VERSION:3.0", "UID:alan-1", "FN:Alan Turing", "EMAIL:alan@example.com", "END:VCARD", ""].join("\r\n")));
  davAccount("bob@example.com").calendars.set("main", { name: "Bob calendar", component: "VEVENT", objects: new Map() });
}

function serveDav(request: IncomingMessage, response: ServerResponse): void {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => {
    chunks.push(chunk);
  });
  request.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    const user = davUser(request.headers.authorization);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers)) if (typeof value === "string" && key !== "authorization") headers[key] = value;
    const path = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
    davLog.push({ user, method: request.method ?? "", path, headers, body });
    if (user === null) {
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"', "Content-Type": "text/plain" });
      response.end(`Authentication failed for ${davPassword(request.headers.authorization)}`);
      return;
    }
    handleDav(davAccount(user), user, request.method ?? "", path, headers, body, response);
  });
}

function davPassword(header: string | undefined): string {
  if (header === undefined || !header.startsWith("Basic ")) return "";
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  return decoded.slice(decoded.indexOf(":") + 1);
}

function davUser(header: string | undefined): string | null {
  if (header === undefined || !header.startsWith("Basic ")) return null;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  const user = decoded.slice(0, colon);
  const account = accounts.get(user);
  return account !== undefined && account.password === decoded.slice(colon + 1) && davAccounts.has(user) ? user : null;
}

function handleDav(
  account: DavAccount,
  user: string,
  method: string,
  path: string,
  headers: Readonly<Record<string, string>>,
  body: string,
  response: ServerResponse,
): void {
  const base = `/${account.slug}`;
  const principal = `${base}/principal/`;
  const calendarHome = `${base}/calendars/`;
  const contactsHome = `${base}/contacts/`;
  if (method === "PROPFIND" && path === "/") {
    multistatus(response, [davResponse("/", `<d:current-user-principal><d:href>${principal}</d:href></d:current-user-principal>`)]);
    return;
  }
  if (method === "PROPFIND" && path === principal) {
    if (body.includes("calendar-home-set")) {
      const home = user === "eve@example.com" ? "https://caldav.example.net/eve/" : `https://127.0.0.1:${String(davPort)}${calendarHome}`;
      multistatus(response, [davResponse(principal, `<c:calendar-home-set><d:href>${home}</d:href></c:calendar-home-set>`)]);
      return;
    }
    if (user === "nocards@example.com") {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end("server text that must not leak");
      return;
    }
    multistatus(response, [davResponse(principal, `<a:addressbook-home-set><d:href>${contactsHome}</d:href></a:addressbook-home-set>`)]);
    return;
  }
  if (method === "PROPFIND" && path === calendarHome) {
    const items = [davResponse(calendarHome, "<d:resourcetype><d:collection/></d:resourcetype>")];
    for (const [id, calendar] of account.calendars) {
      items.push(davResponse(
        `${calendarHome}${id}/`,
        `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${calendar.name}</d:displayname><c:supported-calendar-component-set><c:comp name="${calendar.component}"/></c:supported-calendar-component-set>${calendar.color === undefined ? "" : `<i:calendar-color>${calendar.color}</i:calendar-color>`}`,
      ));
    }
    multistatus(response, items);
    return;
  }
  if (method === "PROPFIND" && path === contactsHome) {
    multistatus(response, [
      davResponse(contactsHome, "<d:resourcetype><d:collection/></d:resourcetype>"),
      davResponse(`${contactsHome}card/`, "<d:resourcetype><d:collection/><a:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname>"),
    ]);
    return;
  }
  if (path.startsWith(contactsHome)) {
    const rest = path.slice(contactsHome.length);
    if (method === "REPORT" && rest === "card/") {
      const match = /<a:text-match[^>]*>([^<]*)<\/a:text-match>/.exec(body);
      const needle = (match?.[1] ?? "").toLowerCase();
      const items = [...account.cards].filter(([, card]) => card.data.split("\r\n").some((line) => /^(item\d+\.)?(FN|EMAIL|TEL|ORG|NICKNAME)[;:]/.test(line) && line.slice(line.indexOf(":") + 1).toLowerCase().includes(needle)))
        .map(([name, card]) => davResponse(`${contactsHome}card/${name}`, `<d:getetag>${xml(card.etag)}</d:getetag><a:address-data>${xml(card.data)}</a:address-data>`));
      multistatus(response, items);
      return;
    }
    const card = rest.startsWith("card/") ? account.cards.get(rest.slice(5)) : undefined;
    if (method === "GET" && card !== undefined) {
      response.writeHead(200, { "Content-Type": "text/vcard", ETag: card.etag });
      response.end(card.data);
      return;
    }
    response.writeHead(method === "GET" ? 404 : 405);
    response.end();
    return;
  }
  if (path.startsWith(calendarHome)) {
    const [calendarId = "", objectName = ""] = path.slice(calendarHome.length).split("/");
    const calendar = account.calendars.get(calendarId);
    if (calendar === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }
    if (method === "REPORT" && objectName === "") {
      const kind = body.includes('comp-filter name="VTODO"') ? "VTODO" : "VEVENT";
      const range = /<c:time-range start="(\d{8}T\d{6}Z)" end="(\d{8}T\d{6}Z)"/.exec(body);
      const items = [...calendar.objects]
        .filter(([, object]) => object.data.includes(`BEGIN:${kind}`))
        .filter(([, object]) => range === null || overlaps(object.data, stampTime(range[1] ?? ""), stampTime(range[2] ?? "")))
        .map(([name, object]) => davResponse(`${calendarHome}${calendarId}/${name}`, `<d:getetag>${xml(object.etag)}</d:getetag><c:calendar-data>${xml(object.data)}</c:calendar-data>`));
      multistatus(response, items);
      return;
    }
    const object = calendar.objects.get(objectName);
    if (method === "GET") {
      if (object === undefined) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/calendar", ETag: object.servedEtag ?? object.etag });
      response.end(object.data);
      return;
    }
    if (method === "PUT") {
      if (headers["if-none-match"] === "*" && object !== undefined) {
        response.writeHead(412);
        response.end();
        return;
      }
      if (headers["if-match"] !== undefined && (object === undefined || headers["if-match"] !== object.etag)) {
        response.writeHead(412);
        response.end();
        return;
      }
      calendar.objects.set(objectName, davObject(body));
      response.writeHead(object === undefined ? 201 : 204);
      response.end();
      return;
    }
    if (method === "DELETE") {
      if (object === undefined) {
        response.writeHead(404);
        response.end();
        return;
      }
      calendar.objects.delete(objectName);
      response.writeHead(204);
      response.end();
      return;
    }
  }
  response.writeHead(404);
  response.end();
}

function overlaps(data: string, from: number, to: number): boolean {
  const start = /DTSTART[^:\r\n]*:(\d{8}(T\d{6}Z?)?)/.exec(data)?.[1];
  const end = /DTEND[^:\r\n]*:(\d{8}(T\d{6}Z?)?)/.exec(data)?.[1] ?? start;
  if (start === undefined || end === undefined) return false;
  return stampTime(start) < to && stampTime(end) > from;
}

function stampTime(stamp: string): number {
  const day = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
  if (stamp.length === 8) return Date.parse(`${day}T00:00:00Z`);
  return Date.parse(`${day}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
}

function unfold(text: string): string {
  return text.replace(/\r\n[ \t]/g, "");
}

function davResponse(href: string, props: string): string {
  return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
}

function multistatus(response: ServerResponse, items: readonly string[]): void {
  response.writeHead(207, { "Content-Type": "application/xml; charset=utf-8" });
  response.end(`<?xml version="1.0" encoding="UTF-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="urn:ietf:params:xml:ns:carddav" xmlns:i="http://apple.com/ns/ical/">${items.join("")}</d:multistatus>`);
}

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function listen(server: https.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("the fake DAV server did not bind"));
        return;
      }
      resolve(address.port);
    });
  });
}
