import { mkdtempSync, rmSync } from "node:fs";
import { Script } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { addConnection, callConnection, readConnection, testConnection, type McpClient } from "../connectors/connectors.js";
import { migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { readPrimary, registerPrimary } from "../devices/devices.js";
import { loadCatalog, shippedCatalogRoot } from "../plugins/catalog.js";
import { installPlugin } from "../plugins/install.js";
import { readPlugin } from "../plugins/read.js";
import type { SecretStore } from "../secrets/store.js";
import { createMacICloud, deniedText } from "./device.js";
import { HELPER_SOURCE, OSASCRIPT } from "./helper.js";
import { planCall } from "./plan.js";
import { accessReport, offlineText, withMacICloud } from "./route.js";
import { MAC_TOOLS } from "./tools.js";
import { fakeOsascript, type Ran } from "./fake-osascript.test-util.js";

const NOW = "2026-11-02T03:04:05.000Z";
const NOW_MS = Date.parse(NOW);
const databases: DatabaseSync[] = [];
const directories: string[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
  removeTempDirs();
});

describe("iCloud on a Mac: planning a call", () => {
  it("uses the app-specific password bridge's rules before anything runs on the Mac", () => {
    expect(planCall("icloud_mail_list_messages", {}, NOW_MS)).toEqual({ op: "mail_messages", mailbox: "INBOX", since: null, unread: false, limit: 20 });
    expect(planCall("icloud_mail_list_messages", { since: "2026-11-01", unread: true, limit: 5 }, NOW_MS)).toMatchObject({
      since: Date.UTC(2026, 10, 1),
      unread: true,
      limit: 5,
    });
    expect(planCall("icloud_calendar_list_events", {}, NOW_MS)).toMatchObject({ from: NOW_MS, to: NOW_MS + 7 * 86_400_000, limit: 50 });
    expect(() => planCall("icloud_calendar_list_events", { from: "2026-11-02T09:00:00" }, NOW_MS)).toThrow(/Z or an offset/);
    expect(() => planCall("icloud_calendar_list_events", { from: "2026-01-01", to: "2027-06-01" }, NOW_MS)).toThrow(/366 days/);
    expect(() => planCall("icloud_mail_list_messages", { folder: "x" }, NOW_MS)).toThrow(/unknown field folder/);
    expect(() => planCall("icloud_mail_list_messages", { limit: 51 }, NOW_MS)).toThrow(/limit/);
    expect(() => planCall("icloud_reminders_list", { status: "late" }, NOW_MS)).toThrow(/status/);
    expect(() => planCall("icloud_contacts_search", {}, NOW_MS)).toThrow(/query is required/);
    expect(() => planCall("icloud_notes_list", {}, NOW_MS)).toThrow(/no tool/);
  });

  it("keeps a whole-day event in the Mac's own days and refuses attendees", () => {
    expect(planCall("icloud_calendar_create_event", { calendar: "cal-1", title: "Trip", start: "2026-12-01" }, NOW_MS)).toEqual({
      op: "create_event",
      calendar: "cal-1",
      title: "Trip",
      start: { date: "2026-12-01" },
      end: { date: "2026-12-02" },
      allDay: true,
      location: null,
      description: null,
    });
    expect(planCall("icloud_calendar_create_event", { calendar: "cal-1", title: "Call", start: "2026-12-01T09:00:00+09:00" }, NOW_MS)).toMatchObject({
      start: { ms: Date.parse("2026-12-01T00:00:00Z") },
      end: { ms: Date.parse("2026-12-01T01:00:00Z") },
      allDay: false,
    });
    expect(() =>
      planCall("icloud_calendar_create_event", { calendar: "cal-1", title: "Call", start: "2026-12-01", end: "2026-12-01T10:00:00Z" }, NOW_MS),
    ).toThrow(/both be dates/);
    expect(() =>
      planCall("icloud_calendar_create_event", { calendar: "cal-1", title: "Call", start: "2026-12-01", attendees: ["test@example.com"] }, NOW_MS),
    ).toThrow(/app-specific password/);
    expect(() => planCall("icloud_calendar_update_event", { id: "e1" }, NOW_MS)).toThrow(/at least one field/);
    expect(() => planCall("icloud_calendar_create_event", { calendar: "c", title: "t", start: "2026-02-30" }, NOW_MS)).toThrow(/not a real date/);
  });
});

describe("iCloud on a Mac: the helper", () => {
  it("runs osascript with the request on stdin, never in the process arguments", async () => {
    const ran: Ran[] = [];
    const mac = createMacICloud({ platform: "darwin", run: fakeOsascript(ran), now: () => new Date(NOW) });
    const result = await mac.call("icloud_contacts_search", { query: "Test Person" });
    expect(result).toEqual({ ok: true, text: JSON.stringify({ op: "contacts" }) });
    expect(ran).toEqual([{ command: OSASCRIPT, args: ["-l", "JavaScript"], request: { op: "contacts", query: "Test Person", limit: 20 } }]);
    expect(JSON.stringify(ran[0]?.args)).not.toContain("Test Person");
  });

  it("does not start osascript for a call it refuses", async () => {
    const ran: Ran[] = [];
    const mac = createMacICloud({ platform: "darwin", run: fakeOsascript(ran) });
    expect(await mac.call("icloud_calendar_list_events", { from: "2026-11-02T09:00:00" })).toMatchObject({ ok: false });
    expect(await mac.call("icloud_drive_list", {})).toEqual({ ok: false, text: "This connection has no tool with that name." });
    expect(ran).toEqual([]);
  });

  it("names the service macOS refused and where to change it", async () => {
    const ran: Ran[] = [];
    const mac = createMacICloud({
      platform: "darwin",
      run: fakeOsascript(ran, {
        contacts: { ok: false, denied: "contacts", state: "denied" },
        mail_mailboxes: { ok: false, denied: "mail", state: "denied" },
        calendars: { ok: false, missing: "calendar" },
      }),
    });
    expect(await mac.call("icloud_contacts_search", { query: "x" })).toEqual({
      ok: false,
      text: "Contacts is not allowed for Maru on this Mac. To change it, open System Settings → Privacy & Security → Contacts, and turn on Maru.",
    });
    const mail = await mac.call("icloud_mail_list_mailboxes", {});
    expect(mail.text).toContain("Privacy & Security → Automation");
    expect((await mac.call("icloud_calendar_list_calendars", {})).text).toContain("has no iCloud Calendar");
    expect(deniedText("calendar", "denied")).toContain("Privacy & Security → Calendars");
    expect(deniedText("reminders", "restricted")).toContain("restricted");
  });

  it("refuses on a device that is not a Mac", async () => {
    const ran: Ran[] = [];
    const mac = createMacICloud({ platform: "linux", run: fakeOsascript(ran) });
    await expect(mac.access(true)).rejects.toThrow(/needs macOS/);
    await expect(mac.call("icloud_calendar_list_calendars", {})).rejects.toThrow(/needs macOS/);
    expect(ran).toEqual([]);
  });

  it("is JavaScript for Automation that reads Mail without writing to it", () => {
    expect(HELPER_SOURCE).toContain('ObjC.import("EventKit")');
    expect(HELPER_SOURCE).toContain('ObjC.import("Contacts")');
    expect(HELPER_SOURCE).toContain("JSON.stringify(main(REQUEST))");
    for (const write of ["delete(", ".move(", "readStatus =", "send(", "make("]) expect(HELPER_SOURCE).not.toContain(write);
    expect(() => new Script(HELPER_SOURCE)).not.toThrow();
  });
});

describe("iCloud on a Mac: the catalog", () => {
  it("has the tools and effects of the app-specific password connector, and one plain Mac field", () => {
    const root = shippedCatalogRoot();
    if (root === null) throw new Error("shipped catalog missing");
    const entry = loadCatalog(root).find((item) => item.id === "icloud");
    if (entry === undefined) throw new Error("missing icloud");
    const manifest = readPlugin(entry.dir);
    const password = manifest.connectors.find((item) => item.id === "icloud");
    const mac = manifest.connectors.find((item) => item.id === "icloud-mac");
    if (password === undefined || mac === undefined) throw new Error("missing connector");
    const effects = (rules: typeof mac.toolRules) => Object.fromEntries(rules.map((rule) => [rule.name, rule.effect]));
    expect(effects(mac.toolRules)).toEqual(effects(password.toolRules));
    expect(MAC_TOOLS.map((tool) => tool.name).sort()).toEqual(password.toolRules.map((rule) => rule.name).sort());
    expect(mac.auth).toBe("key");
    expect(mac.keyFields).toEqual([{ id: "mac", label: "Mac", where: "env", name: "ICLOUD_MAC_DEVICE", secret: false }]);
    expect(mac.guidelines).toContain("System Settings → Privacy & Security");
    expect(mac.guidelines).toContain("app-specific password");
  });
});

describe("iCloud on a Mac: the primary is the Mac", () => {
  it("tests and calls on this machine, and reports each service macOS refused", async () => {
    const db = open();
    registerPrimary(db, NOW);
    const primary = readPrimary(db);
    if (primary === null) throw new Error("no primary");
    installPlugin(db, tempDir(), { key: "k-icloud", catalog: "icloud" }, NOW, "local");
    const secrets = memorySecrets();
    await addConnection(db, secrets, { id: "icloud-mac-here", connector: "icloud-mac", label: "this-mac", fields: [{ field: "mac", value: primary }] }, NOW);
    const ran: Ran[] = [];
    const local = createMacICloud({
      platform: "darwin",
      run: fakeOsascript(ran, {
        access: { ok: true, result: { calendar: "granted", reminders: "granted", contacts: "denied", mail: "granted" } },
        contacts: { ok: false, denied: "contacts", state: "denied" },
      }),
    });
    const inner = refusingClient();
    const mcp = withMacICloud(inner, { db: () => db, asks: () => null, local });
    expect(await testConnection(db, secrets, mcp, "icloud-mac-here", NOW)).toEqual({ outcome: "ok", tools: MAC_TOOLS.length });
    const stored = readConnection(db, "icloud-mac-here");
    expect(stored?.state).toBe("connected");
    expect(stored?.detail).toContain("Calendar allowed, Reminders allowed, Contacts denied, Mail allowed.");
    expect(stored?.detail).toContain("To allow Contacts, open System Settings → Privacy & Security → Contacts, and turn on Maru.");
    expect(ran[0]?.request).toEqual({ op: "access", prompt: true });
    const effects = Object.fromEntries((stored?.tools ?? []).map((tool) => [tool.name, tool.effect]));
    expect(effects.icloud_calendar_delete_event).toBe("irreversible");
    expect(effects.icloud_reminders_create).toBe("write");

    const listed = await callConnection(db, secrets, mcp, "icloud-mac-here", "icloud_calendar_list_calendars", {}, NOW);
    expect(listed).toEqual({ ok: true, result: { content: [{ type: "text", text: JSON.stringify({ op: "calendars" }) }] } });
    const denied = await callConnection(db, secrets, mcp, "icloud-mac-here", "icloud_contacts_search", { query: "x" }, NOW);
    expect(denied).toMatchObject({ ok: true, result: { isError: true } });
    expect(JSON.stringify(denied)).toContain("Privacy & Security → Contacts");
    expect(readConnection(db, "icloud-mac-here")?.state).toBe("connected");
    expect(inner.calls).toEqual([]);
  });

  it("needs permission when macOS allowed no service", async () => {
    const db = open();
    registerPrimary(db, NOW);
    installPlugin(db, tempDir(), { key: "k-icloud", catalog: "icloud" }, NOW, "local");
    const secrets = memorySecrets();
    await addConnection(db, secrets, { id: "icloud-mac-here", connector: "icloud-mac", label: "this-mac", fields: [{ field: "mac", value: readPrimary(db) ?? "" }] }, NOW);
    const none = { ok: true, result: { calendar: "denied", reminders: "denied", contacts: "denied", mail: "denied" } };
    const mcp = withMacICloud(refusingClient(), { db: () => db, asks: () => null, local: createMacICloud({ platform: "darwin", run: fakeOsascript([], { access: none }) }) });
    const outcome = await testConnection(db, secrets, mcp, "icloud-mac-here", NOW);
    expect(outcome.outcome).toBe("failed");
    expect(readConnection(db, "icloud-mac-here")?.state).toBe("needs_permission");
    expect(readConnection(db, "icloud-mac-here")?.lastError).toContain("Privacy & Security → Automation");
  });

  it("says when the server is not a Mac", async () => {
    const db = open();
    registerPrimary(db, NOW);
    installPlugin(db, tempDir(), { key: "k-icloud", catalog: "icloud" }, NOW, "local");
    const secrets = memorySecrets();
    await addConnection(db, secrets, { id: "icloud-mac-here", connector: "icloud-mac", label: "this-mac", fields: [{ field: "mac", value: readPrimary(db) ?? "" }] }, NOW);
    const mcp = withMacICloud(refusingClient(), { db: () => db, asks: () => null, local: null });
    const outcome = await testConnection(db, secrets, mcp, "icloud-mac-here", NOW);
    expect(outcome).toMatchObject({ outcome: "failed" });
    expect(JSON.stringify(outcome)).toContain("is not a Mac");
  });
});

describe("iCloud on a Mac: words", () => {
  it("reports what each service allows, and nothing when all is well", () => {
    expect(accessReport("test-mac", { calendar: "granted", reminders: "granted", contacts: "granted", mail: "granted" })).toBeNull();
    const report = accessReport("test-mac", { calendar: "granted", reminders: "not_determined", contacts: "denied", mail: "no_account" });
    expect(report).toContain("On test-mac: Calendar allowed, Reminders not answered, Contacts denied, Mail has no iCloud account.");
    expect(report).toContain("Answer the macOS prompt");
    expect(offlineText("test-mac")).toContain("test-mac is offline");
    expect(offlineText("test-mac")).toContain("app-specific password");
  });
});

function refusingClient(): McpClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    listTools() {
      calls.push("listTools");
      return Promise.resolve({ ok: false, error: "the inner client was used", kind: "error" });
    },
    callTool(input) {
      calls.push(input.name);
      return Promise.resolve({ ok: false, error: "the inner client was used", kind: "error" });
    },
  };
}

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  return db;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "maru-icloud-mac-"));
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
  } as SecretStore;
}
