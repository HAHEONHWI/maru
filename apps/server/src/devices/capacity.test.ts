import { spawnSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { eventsAfter, migrate, newestSeq, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { renderEvent } from "../protocol/events.js";
import {
  CAPACITY_SCRIPT,
  PROBE_KEEP_MS,
  REPORT_INTERVAL_MS,
  REPORT_STALE_MS,
  applyReport,
  parseCapacityOutput,
  refreshSshCapacity,
  sweepCapacity,
  type CapacityReading,
  type SshReading,
} from "./capacity.js";
import { listDevices, readDevice, readFreeMemory } from "./devices.js";

const START = Date.parse("2026-01-02T03:04:05.000Z");
const READING: CapacityReading = { cores: 8, load: 1.5, totalMemory: 16_000, freeMemory: 9_000, workers: 2 };
const SSH_READING: SshReading = { cores: 4, load: 0.25, totalMemory: 8_000, freeMemory: 3_000 };
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

interface Clock {
  readonly now: () => Date;
  readonly advance: (ms: number) => void;
}

function fakeClock(): Clock {
  let time = START;
  return {
    now: () => new Date(time),
    advance: (ms) => {
      time += ms;
    },
  };
}

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  const insert = db.prepare("INSERT INTO devices (id, name, kind, ssh_alias, paired_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)");
  const paired = new Date(START).toISOString();
  insert.run("dev-primary", "primary", "primary", null, paired, null);
  insert.run("dev-joined", "Laptop", "joined", null, paired, null);
  insert.run("dev-client", "Phone", "client", null, paired, null);
  insert.run("dev-gone", "Gone", "joined", null, paired, paired);
  insert.run("dev-ssh", "Box", "ssh", "test-box", paired, null);
  return db;
}

function countingProbe(answer: () => SshReading | null): { readonly calls: string[]; readonly probe: (host: string) => Promise<SshReading | null> } {
  const calls: string[] = [];
  return {
    calls,
    probe: (host) => {
      calls.push(host);
      return Promise.resolve(answer());
    },
  };
}

describe("capacity reports", () => {
  it("shows a joined device offline and the primary online before any report", () => {
    const db = open();
    expect(readDevice(db, "dev-primary")).toMatchObject({ state: "online" });
    expect(readDevice(db, "dev-joined")).toMatchObject({ state: "offline" });
    expect(readDevice(db, "dev-joined")).not.toHaveProperty("capacity");
    expect(readDevice(db, "dev-ssh")).not.toHaveProperty("state");
    expect(readDevice(db, "dev-client")).not.toHaveProperty("state");
  });

  it("sends one device event when the first report brings the device online", () => {
    const db = open();
    const clock = fakeClock();
    const before = newestSeq(db);
    expect(applyReport(db, "dev-joined", READING, clock.now())).toBe(true);
    const events = eventsAfter(db, before);
    expect(events.map((event) => [event.type, event.ref])).toEqual([["device", "dev-joined"]]);
    const [event] = events;
    if (event === undefined) throw new Error("expected a device event");
    expect(renderEvent(db, event, null)).toMatchObject({
      event: "device",
      data: { id: "dev-joined", state: "online", capacity: { ...READING, reportedAt: clock.now().toISOString() } },
    });
  });

  it("updates the row and sends no event for a plain report", () => {
    const db = open();
    const clock = fakeClock();
    applyReport(db, "dev-joined", READING, clock.now());
    const before = newestSeq(db);
    clock.advance(REPORT_INTERVAL_MS);
    const next = { ...READING, load: 3.25, freeMemory: 4_000, workers: 5 };
    expect(applyReport(db, "dev-joined", next, clock.now())).toBe(false);
    expect(eventsAfter(db, before)).toEqual([]);
    const listed = listDevices(db).find((device) => device.id === "dev-joined");
    expect(listed).toMatchObject({ state: "online", capacity: { ...next, reportedAt: clock.now().toISOString() } });
    expect(readFreeMemory(db).get("dev-joined")).toBe(4_000);
  });

  it("sends one event when the reports stop and one when they start again", () => {
    const db = open();
    const clock = fakeClock();
    applyReport(db, "dev-joined", READING, clock.now());
    const before = newestSeq(db);
    clock.advance(REPORT_STALE_MS);
    expect(sweepCapacity(db, () => true, clock.now())).toBe(0);
    expect(eventsAfter(db, before)).toEqual([]);
    clock.advance(1);
    expect(sweepCapacity(db, () => true, clock.now())).toBe(1);
    expect(sweepCapacity(db, () => true, clock.now())).toBe(0);
    expect(eventsAfter(db, before).map((event) => [event.type, event.ref])).toEqual([["device", "dev-joined"]]);
    expect(readDevice(db, "dev-joined")).toMatchObject({ state: "offline", capacity: READING });
    expect(readFreeMemory(db).has("dev-joined")).toBe(false);
    applyReport(db, "dev-joined", READING, clock.now());
    expect(eventsAfter(db, before)).toHaveLength(2);
    expect(readDevice(db, "dev-joined")).toMatchObject({ state: "online" });
  });

  it("turns a device offline when its connection is gone", () => {
    const db = open();
    const clock = fakeClock();
    applyReport(db, "dev-joined", READING, clock.now());
    const before = newestSeq(db);
    expect(sweepCapacity(db, () => false, clock.now())).toBe(1);
    expect(eventsAfter(db, before)).toHaveLength(1);
    expect(readDevice(db, "dev-joined")).toMatchObject({ state: "offline" });
  });

  it("refuses a report for a device that is not a joined device", () => {
    const db = open();
    const clock = fakeClock();
    for (const id of ["dev-primary", "dev-client", "dev-ssh", "dev-gone", "dev-none"]) {
      expect(() => applyReport(db, id, READING, clock.now())).toThrow(MethodError);
    }
    expect(eventsAfter(db, 0)).toEqual([]);
  });
});

describe("ssh capacity probe", () => {
  it("does not probe again for a second placement within a minute", async () => {
    const db = open();
    const clock = fakeClock();
    const probe = countingProbe(() => SSH_READING);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(probe.calls).toEqual(["test-box"]);
    const first = clock.now().toISOString();
    expect(readDevice(db, "dev-ssh")).toMatchObject({ state: "online", capacity: { ...SSH_READING, workers: 0, reportedAt: first } });
    expect(readFreeMemory(db).get("dev-ssh")).toBe(3_000);
    clock.advance(PROBE_KEEP_MS - 1);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(probe.calls).toHaveLength(1);
    expect(readDevice(db, "dev-ssh")).toMatchObject({ capacity: { reportedAt: first } });
    clock.advance(1);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(probe.calls).toHaveLength(2);
    expect(readDevice(db, "dev-ssh")).toMatchObject({ capacity: { reportedAt: clock.now().toISOString() } });
  });

  it("shares one probe between placements that overlap", async () => {
    const db = open();
    const clock = fakeClock();
    const probe = countingProbe(() => SSH_READING);
    await Promise.all([refreshSshCapacity(db, clock.now, probe.probe), refreshSshCapacity(db, clock.now, probe.probe)]);
    expect(probe.calls).toHaveLength(1);
  });

  it("sends a device event only when the probe changes the state", async () => {
    const db = open();
    const clock = fakeClock();
    let answer: SshReading | null = SSH_READING;
    const probe = countingProbe(() => answer);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(eventsAfter(db, 0).map((event) => event.ref)).toEqual(["dev-ssh"]);
    clock.advance(PROBE_KEEP_MS);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(eventsAfter(db, 0)).toHaveLength(1);
    answer = null;
    clock.advance(PROBE_KEEP_MS);
    await refreshSshCapacity(db, clock.now, probe.probe);
    expect(eventsAfter(db, 0)).toHaveLength(2);
    expect(readDevice(db, "dev-ssh")).toMatchObject({ state: "offline", capacity: SSH_READING });
    expect(readFreeMemory(db).has("dev-ssh")).toBe(false);
  });

  it("treats a probe that throws as an unreachable device", async () => {
    const db = open();
    const clock = fakeClock();
    await refreshSshCapacity(db, clock.now, () => Promise.reject(new Error("no route")));
    expect(readDevice(db, "dev-ssh")).toMatchObject({ state: "offline" });
    expect(readDevice(db, "dev-ssh")).not.toHaveProperty("capacity");
  });

  it("counts the Workers the primary runs on the ssh device", async () => {
    const db = open();
    const clock = fakeClock();
    db.exec("PRAGMA foreign_keys = OFF");
    const insert = db.prepare(
      "INSERT INTO workers (id, bot_id, conversation_id, kind, prompt, status, title, device_id, capabilities, started_at, updated_at) VALUES (?, 'bot-test', 'conv-test', 'terminal', 'p', ?, 't', ?, '[]', ?, ?)",
    );
    const at = clock.now().toISOString();
    insert.run("w-1", "running", "dev-ssh", at, at);
    insert.run("w-2", "waiting", "dev-ssh", at, at);
    insert.run("w-3", "done", "dev-ssh", at, at);
    insert.run("w-4", "running", "dev-primary", at, at);
    await refreshSshCapacity(db, clock.now, () => Promise.resolve(SSH_READING));
    expect(readDevice(db, "dev-ssh")).toMatchObject({ capacity: { workers: 2 } });
  });

  it("runs the probe script in a local shell", () => {
    const ran = spawnSync("sh", ["-s"], { input: CAPACITY_SCRIPT, encoding: "utf8" });
    expect(ran.status).toBe(0);
    const reading = parseCapacityOutput(ran.stdout);
    expect(reading).not.toBeNull();
    expect(reading?.cores).toBeGreaterThan(0);
    expect(reading?.totalMemory).toBeGreaterThanOrEqual(reading?.freeMemory ?? 0);
  });

  it("reads the probe script's answer", () => {
    expect(parseCapacityOutput("maru-capacity 1\n8\n0.52\n16000000000\n9000000000\n")).toEqual({
      cores: 8,
      load: 0.52,
      totalMemory: 16_000_000_000,
      freeMemory: 9_000_000_000,
    });
    expect(parseCapacityOutput("maru-runs 1\n8\n0.52\n1\n1\n")).toBeNull();
    expect(parseCapacityOutput("maru-capacity 1\n8\n0.52\n")).toBeNull();
    expect(parseCapacityOutput("maru-capacity 1\n8\nbusy\n1\n1\n")).toBeNull();
    expect(parseCapacityOutput("maru-capacity 1\n0\n0.5\n1\n1\n")).toBeNull();
  });
});
