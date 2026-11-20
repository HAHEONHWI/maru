import type { DatabaseSync } from "node:sqlite";
import type { BotGroup } from "@chaeyn/maru-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { migrate, openDatabase, eventsAfter } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import { MethodError } from "../protocol/errors.js";
import { renderEvent } from "../protocol/events.js";
import { readPrefs, setAppearance, setGroups, setPins } from "./prefs.js";

const NOW = "2026-01-02T03:04:05.000Z";
const dbs: DatabaseSync[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  removeTempDirs();
});

function open(file = tempDatabaseFile()): DatabaseSync {
  const db = openDatabase(file);
  dbs.push(db);
  migrate(db);
  return db;
}

const group: BotGroup = {
  id: "research",
  name: "Research",
  coordinatorId: "main",
  memberIds: ["main", "scout"],
  sessionKey: "agent:main:group-research",
  createdAt: 1,
  updatedAt: 2,
};

function rendered(db: DatabaseSync) {
  return eventsAfter(db, 0)
    .map((event) => renderEvent(db, event))
    .filter((frame) => frame !== null);
}

describe("client prefs", () => {
  it("starts empty", () => {
    expect(readPrefs(open())).toEqual({ pins: [], groups: [], appearance: [] });
  });

  it("keeps the pin order, groups, and appearance across a reopen", () => {
    const file = tempDatabaseFile();
    const db = open(file);
    expect(setPins(db, { pins: ["scout", "main"], key: "k1" }, NOW)).toEqual({ pins: ["scout", "main"] });
    setGroups(db, { groups: [group, { ...group, id: "ops", name: "Ops" }], key: "k2" }, NOW);
    setAppearance(db, { bot: "main", key: "k3", avatarId: "star", colorSlot: 3, displayName: " Ada " }, NOW);
    setAppearance(db, { bot: "scout", key: "k4", colorSlot: 2 }, NOW);
    db.close();
    dbs.splice(0);
    expect(readPrefs(open(file))).toEqual({
      pins: ["scout", "main"],
      groups: [group, { ...group, id: "ops", name: "Ops" }],
      appearance: [
        { bot: "main", avatarId: "star", colorSlot: 3, displayName: "Ada" },
        { bot: "scout", colorSlot: 2 },
      ],
    });
  });

  it("stores an empty list as given and clears appearance only when asked", () => {
    const db = open();
    setPins(db, { pins: ["main"], key: "k1" }, NOW);
    setGroups(db, { groups: [group], key: "k2" }, NOW);
    setAppearance(db, { bot: "main", key: "k3", avatarId: "star" }, NOW);
    setAppearance(db, { bot: "scout", key: "k4", avatarId: "gem" }, NOW);
    setPins(db, { pins: [], key: "k5" }, NOW);
    setGroups(db, { groups: [], key: "k6" }, NOW);
    expect(setAppearance(db, { bot: "main", key: "k7" }, NOW)).toEqual({ bot: "main" });
    expect(readPrefs(db)).toEqual({ pins: [], groups: [], appearance: [{ bot: "scout", avatarId: "gem" }] });
  });

  it("emits one event per change, none for a resend or an unchanged value", () => {
    const db = open();
    setPins(db, { pins: ["main"], key: "k1" }, NOW);
    setPins(db, { pins: ["other"], key: "k1" }, NOW);
    setPins(db, { pins: ["main"], key: "k2" }, NOW);
    setGroups(db, { groups: [group], key: "k3" }, NOW);
    setAppearance(db, { bot: "main", key: "k4", displayName: "Ada" }, NOW);
    setAppearance(db, { bot: "main", key: "k5" }, NOW);
    expect(readPrefs(db).pins).toEqual(["main"]);
    expect(rendered(db).map((frame) => frame.data)).toEqual([
      { change: "pins", pins: ["main"] },
      { change: "groups", groups: [group] },
      { change: "appearance", bot: "main" },
      { change: "appearance", bot: "main" },
    ]);
  });

  it("refuses duplicate ids, a group without its coordinator, and a blank name", () => {
    const db = open();
    const refused = (call: () => unknown) => {
      expect(call).toThrow(MethodError);
      try {
        call();
      } catch (error) {
        expect((error as MethodError).code).toBe("invalid_params");
      }
    };
    refused(() => setPins(db, { pins: ["main", "main"], key: "k1" }, NOW));
    refused(() => setGroups(db, { groups: [group, group], key: "k2" }, NOW));
    refused(() => setGroups(db, { groups: [{ ...group, memberIds: ["scout", "scout"] }], key: "k3" }, NOW));
    refused(() => setGroups(db, { groups: [{ ...group, memberIds: ["scout", "other"] }], key: "k4" }, NOW));
    refused(() => setGroups(db, { groups: [{ ...group, name: "  " }], key: "k5" }, NOW));
    refused(() => setAppearance(db, { bot: "main", key: "k6", displayName: "   " }, NOW));
    expect(readPrefs(db)).toEqual({ pins: [], groups: [], appearance: [] });
  });
});
