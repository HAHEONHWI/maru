import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { callConnection } from "../connectors/connectors.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { startJoinedDaemon, type JoinedDaemon } from "../join/daemon.js";
import type { Services } from "../protocol/dispatch.js";
import { systemPath } from "../test/system-path.test-util.js";
import { fakeOsascript, type Ran } from "./fake-osascript.test-util.js";
import { MAC_TOOLS } from "./tools.js";

const quiet = () => undefined;
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  removeTempHomes();
});

interface World {
  readonly primary: RunningDaemon;
  readonly services: Services;
  readonly device: string;
  readonly mac: JoinedDaemon;
  readonly ran: Ran[];
}

/** A Linux primary for the home server, and a joined daemon that stands for a Mac with a fake osascript. */
async function world(): Promise<World> {
  const server = tempHome();
  const handed: { services?: Services } = {};
  const primary = await startDaemon({
    dataDir: server.dataDir,
    home: server.home,
    port: 0,
    platform: "linux",
    env: {},
    runEnv: { HOME: server.home, PATH: systemPath() },
    stderr: quiet,
    ready: (live) => {
      handed.services = live;
    },
  });
  closers.push(() => primary.close());
  const issued = await callMethod(primary.socketPath, "device.add", { name: "test-mac", kind: "joined", key: randomUUID() });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const home = tempHome();
  const ran: Ran[] = [];
  const mac = await startJoinedDaemon({
    dataDir: home.dataDir,
    home: home.home,
    port: 0,
    join: `http://127.0.0.1:${String(primary.port)}`,
    code: issued.code,
    retryMs: 20,
    stderr: quiet,
    runEnv: { HOME: home.home, PATH: systemPath() },
    platform: "darwin",
    icloudRun: fakeOsascript(ran, {
      access: { ok: true, result: { calendar: "granted", reminders: "granted", contacts: "denied", mail: "granted" } },
      contacts: { ok: false, denied: "contacts", state: "denied" },
      calendars: { ok: true, result: { calendars: [{ id: "cal-home", name: "Home", writable: true }] } },
    }),
  });
  closers.push(() => mac.close());
  const { devices } = await callMethod(primary.socketPath, "device.list", {});
  const device = devices.find((item) => item.kind === "joined")?.id;
  if (device === undefined) throw new Error("the joined device was not registered");
  await until(() => mac.status().join?.state === "connected", "the Mac to connect");
  const services = handed.services;
  if (services === undefined) throw new Error("the primary did not hand over its services");
  return { primary, services, device, mac, ran };
}

async function connect(made: World): Promise<string> {
  await callMethod(made.primary.socketPath, "plugin.install", { key: randomUUID(), catalog: "icloud" });
  const id = "icloud-mac-this-mac";
  await callMethod(made.primary.socketPath, "connection.add", {
    id,
    connector: "icloud-mac",
    label: "this-mac",
    fields: [{ field: "mac", value: made.device }],
  });
  return id;
}

function call(made: World, id: string, tool: string, args: Record<string, unknown> = {}) {
  const { db, secrets, mcp } = made.services;
  return callConnection(db, secrets, mcp, id, tool, args, new Date().toISOString());
}

async function until(check: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("iCloud on a joined Mac, for a bot on the home server", () => {
  it("asks the Mac for the macOS prompts and reports each service", async () => {
    const made = await world();
    const id = await connect(made);
    const tested = await callMethod(made.primary.socketPath, "connection.test", { id });
    expect(tested).toEqual({ outcome: "ok", tools: MAC_TOOLS.length });
    expect(made.ran.map((entry) => entry.request)).toEqual([{ op: "access", prompt: true }]);
    const { connectors } = await callMethod(made.primary.socketPath, "connector.list", {});
    const connection = connectors.find((item) => item.id === "icloud-mac")?.connections[0];
    expect(connection?.state).toBe("connected");
    expect(connection?.detail).toContain("On test-mac: Calendar allowed, Reminders allowed, Contacts denied, Mail allowed.");
    expect(connection?.detail).toContain("System Settings → Privacy & Security → Contacts");
  });

  it("runs a call on the Mac and names a refused service", async () => {
    const made = await world();
    const id = await connect(made);
    await callMethod(made.primary.socketPath, "connection.test", { id });
    const calendars = await call(made, id, "icloud_calendar_list_calendars");
    expect(calendars).toEqual({
      ok: true,
      result: { content: [{ type: "text", text: JSON.stringify({ calendars: [{ id: "cal-home", name: "Home", writable: true }] }) }] },
    });
    const contacts = await call(made, id, "icloud_contacts_search", { query: "Test Person" });
    expect(contacts).toMatchObject({ ok: true, result: { isError: true } });
    expect(JSON.stringify(contacts)).toContain("Contacts is not allowed for Maru on this Mac");
    expect(made.ran.at(-1)?.request).toEqual({ op: "contacts", query: "Test Person", limit: 20 });
    expect(made.ran.every((entry) => entry.args.join(" ") === "-l JavaScript")).toBe(true);
  });

  it("names the Mac when it is offline and keeps the connection", async () => {
    const made = await world();
    const id = await connect(made);
    await callMethod(made.primary.socketPath, "connection.test", { id });
    await made.mac.close();
    const result = await call(made, id, "icloud_calendar_list_calendars");
    expect(result).toMatchObject({ ok: true, result: { isError: true } });
    const text = JSON.stringify(result);
    expect(text).toContain("test-mac is offline");
    expect(text).toContain("app-specific password");
    const { connectors } = await callMethod(made.primary.socketPath, "connector.list", {});
    expect(connectors.find((item) => item.id === "icloud-mac")?.connections[0]?.state).toBe("connected");
    const retest = await callMethod(made.primary.socketPath, "connection.test", { id });
    expect(retest).toMatchObject({ outcome: "failed" });
    expect(JSON.stringify(retest)).toContain("test-mac is offline");
  });
});
