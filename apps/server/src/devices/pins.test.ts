import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { parseDeviceArgs } from "../cli/device.js";
import { eventsAfter, migrate, openDatabase } from "../db/database.js";
import {
  removeTempDirs,
  tempDatabaseFile,
} from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { renderEvent } from "../protocol/events.js";
import { clearPin, listPins, setPin } from "./pins.js";

const NOW = "2026-01-02T03:04:05.000Z";
const FOLDER = "/work/project";
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  dbs.push(db);
  migrate(db);
  addDevice(db, "device-a", null);
  addDevice(db, "device-b", null);
  addDevice(db, "device-gone", NOW);
  return db;
}

function addDevice(
  db: DatabaseSync,
  id: string,
  revokedAt: string | null,
): void {
  db.prepare(
    "INSERT INTO devices (id, name, kind, paired_at, revoked_at) VALUES (?, ?, 'joined', ?, ?)",
  ).run(id, id, NOW, revokedAt);
}

function pinEvents(db: DatabaseSync): number {
  return eventsAfter(db, 0).filter((event) => event.type === "pin").length;
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof MethodError) return error.code;
    throw error;
  }
  return "none";
}

describe("standing pins", () => {
  it("sets a pin and lists it", () => {
    const db = open();
    const pin = setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k1" },
      NOW,
    );
    expect(pin).toEqual({
      scope: "workspace",
      target: FOLDER,
      device: "device-a",
    });
    expect(listPins(db)).toEqual([pin]);
  });

  it("replaces the pin of the same target", () => {
    const db = open();
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k1" },
      NOW,
    );
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-b", key: "k2" },
      NOW,
    );
    expect(listPins(db)).toEqual([
      { scope: "workspace", target: FOLDER, device: "device-b" },
    ]);
  });

  it("orders the list by scope, then target", () => {
    const db = open();
    setPin(
      db,
      { scope: "workspace", target: "/work/b", device: "device-a", key: "k1" },
      NOW,
    );
    setPin(
      db,
      { scope: "workspace", target: "/work/a", device: "device-b", key: "k2" },
      NOW,
    );
    expect(listPins(db).map((pin) => pin.target)).toEqual([
      "/work/a",
      "/work/b",
    ]);
  });

  it("clears a pin", () => {
    const db = open();
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k1" },
      NOW,
    );
    expect(
      clearPin(db, { scope: "workspace", target: FOLDER, key: "k2" }, NOW),
    ).toEqual({});
    expect(listPins(db)).toEqual([]);
  });

  it("clears a missing pin without an error or an event", () => {
    const db = open();
    expect(
      clearPin(db, { scope: "bot", target: "bot-none", key: "k1" }, NOW),
    ).toEqual({});
    expect(pinEvents(db)).toBe(0);
  });

  it("refuses an unknown device, an unknown bot and a revoked device", () => {
    const db = open();
    expect(
      codeOf(() =>
        setPin(
          db,
          {
            scope: "workspace",
            target: FOLDER,
            device: "device-none",
            key: "k1",
          },
          NOW,
        ),
      ),
    ).toBe("not_found");
    expect(
      codeOf(() =>
        setPin(
          db,
          { scope: "bot", target: "bot-none", device: "device-a", key: "k2" },
          NOW,
        ),
      ),
    ).toBe("not_found");
    expect(
      codeOf(() =>
        setPin(
          db,
          {
            scope: "workspace",
            target: FOLDER,
            device: "device-gone",
            key: "k3",
          },
          NOW,
        ),
      ),
    ).toBe("conflict");
    expect(listPins(db)).toEqual([]);
  });

  it("stores one pin event per change, carrying the whole list", () => {
    const db = open();
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k1" },
      NOW,
    );
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k2" },
      NOW,
    );
    expect(pinEvents(db)).toBe(1);
    clearPin(db, { scope: "workspace", target: FOLDER, key: "k3" }, NOW);
    expect(pinEvents(db)).toBe(2);
    const last = eventsAfter(db, 0)
      .filter((event) => event.type === "pin")
      .map((event) => renderEvent(db, event))
      .at(-1);
    expect(last).toMatchObject({ event: "pin", data: { pins: [] } });
  });

  it("applies the same key once", () => {
    const db = open();
    setPin(
      db,
      { scope: "workspace", target: FOLDER, device: "device-a", key: "k1" },
      NOW,
    );
    clearPin(db, { scope: "workspace", target: FOLDER, key: "k2" }, NOW);
    setPin(
      db,
      {
        scope: "workspace",
        target: "/work/other",
        device: "device-b",
        key: "k3",
      },
      NOW,
    );
    clearPin(db, { scope: "workspace", target: "/work/other", key: "k2" }, NOW);
    expect(listPins(db)).toEqual([
      { scope: "workspace", target: "/work/other", device: "device-b" },
    ]);
    expect(pinEvents(db)).toBe(3);
  });
});

describe("maru device pin", () => {
  it("parses ls, set and clear", () => {
    expect(parseDeviceArgs(["pin", "ls"])).toEqual({ action: "pin-ls" });
    expect(
      parseDeviceArgs(["pin", "set", "--workspace", FOLDER, "device-a"]),
    ).toEqual({
      action: "pin-set",
      scope: "workspace",
      target: FOLDER,
      device: "device-a",
    });
    expect(parseDeviceArgs(["pin", "clear", "--bot", "bot-1"])).toEqual({
      action: "pin-clear",
      scope: "bot",
      target: "bot-1",
    });
  });

  it("refuses a pin without a scope or a device", () => {
    expect(() => parseDeviceArgs(["pin", "set", "bot-1", "device-a"])).toThrow(
      "usage",
    );
    expect(() => parseDeviceArgs(["pin", "set", "--bot", "bot-1"])).toThrow(
      "usage",
    );
    expect(() =>
      parseDeviceArgs(["pin", "clear", "--device", "device-a"]),
    ).toThrow("usage");
  });
});
