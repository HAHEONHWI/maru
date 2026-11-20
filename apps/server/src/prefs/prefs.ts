import type { DatabaseSync } from "node:sqlite";
import { array, id, parse, type BotAppearance, type BotGroup, type ClientPrefs, type Params } from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { int, json, text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

const KEY_LIMIT = 256;
const prefsKeys = new WeakMap<DatabaseSync, Map<string, true>>();
const memberIds = array(id, { min: 2, max: 6 });
const APPEARANCE_REF = "appearance:";

export type PrefsRef =
  | { readonly change: "pins" }
  | { readonly change: "groups" }
  | { readonly change: "appearance"; readonly bot: string };

export function readPrefs(db: DatabaseSync): ClientPrefs {
  return { pins: readPins(db), groups: readGroups(db), appearance: readAppearances(db) };
}

export function readPins(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT bot_id FROM client_prefs_pins ORDER BY ord")
    .all()
    .map((row) => text(row, "bot_id"));
}

export function readGroups(db: DatabaseSync): BotGroup[] {
  return db
    .prepare("SELECT * FROM client_prefs_groups ORDER BY ord")
    .all()
    .map((row) => {
      const members = parse(memberIds, json(row, "member_ids"));
      return {
        id: text(row, "id"),
        name: text(row, "name"),
        coordinatorId: text(row, "coordinator_id"),
        memberIds: members.ok ? members.value : [],
        sessionKey: text(row, "session_key"),
        createdAt: int(row, "created_at"),
        updatedAt: int(row, "updated_at"),
      };
    });
}

export function readAppearance(db: DatabaseSync, bot: string): BotAppearance {
  const row = db.prepare("SELECT * FROM client_prefs_appearance WHERE bot_id = ?").get(bot);
  if (row === undefined) return { bot };
  const avatarId = textOrNull(row, "avatar_id");
  const colorSlot = row["color_slot"];
  const displayName = textOrNull(row, "display_name");
  return {
    bot,
    ...(avatarId === null ? {} : { avatarId }),
    ...(typeof colorSlot === "number" ? { colorSlot } : {}),
    ...(displayName === null ? {} : { displayName }),
  };
}

function readAppearances(db: DatabaseSync): BotAppearance[] {
  return db
    .prepare("SELECT bot_id FROM client_prefs_appearance ORDER BY bot_id")
    .all()
    .map((row) => readAppearance(db, text(row, "bot_id")));
}

export function setPins(db: DatabaseSync, params: Params<"prefs.pins.set">, now: string): { pins: readonly string[] } {
  if (seen(db, params.key)) return { pins: readPins(db) };
  assertUnique(params.pins, "pin");
  const pins = withTransaction(db, () => {
    if (same(readPins(db), params.pins)) return params.pins;
    db.prepare("DELETE FROM client_prefs_pins").run();
    const insert = db.prepare("INSERT INTO client_prefs_pins (bot_id, ord) VALUES (?, ?)");
    params.pins.forEach((bot, index) => insert.run(bot, index));
    appendEvent(db, { type: "prefs", ref: "pins", createdAt: now });
    return readPins(db);
  });
  remember(db, params.key);
  return { pins };
}

export function setGroups(db: DatabaseSync, params: Params<"prefs.groups.set">, now: string): { groups: readonly BotGroup[] } {
  if (seen(db, params.key)) return { groups: readGroups(db) };
  assertUnique(
    params.groups.map((group) => group.id),
    "group",
  );
  for (const group of params.groups) assertGroup(group);
  const groups = withTransaction(db, () => {
    if (same(readGroups(db), params.groups)) return params.groups;
    db.prepare("DELETE FROM client_prefs_groups").run();
    const insert = db.prepare(
      `INSERT INTO client_prefs_groups (id, ord, name, coordinator_id, member_ids, session_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    params.groups.forEach((group, index) =>
      insert.run(
        group.id,
        index,
        group.name,
        group.coordinatorId,
        JSON.stringify(group.memberIds),
        group.sessionKey,
        group.createdAt,
        group.updatedAt,
      ),
    );
    appendEvent(db, { type: "prefs", ref: "groups", createdAt: now });
    return readGroups(db);
  });
  remember(db, params.key);
  return { groups };
}

export function setAppearance(db: DatabaseSync, params: Params<"prefs.appearance.set">, now: string): BotAppearance {
  if (seen(db, params.key)) return readAppearance(db, params.bot);
  const next: BotAppearance = {
    bot: params.bot,
    ...(params.avatarId === undefined ? {} : { avatarId: params.avatarId }),
    ...(params.colorSlot === undefined ? {} : { colorSlot: params.colorSlot }),
    ...(params.displayName === undefined ? {} : { displayName: params.displayName.trim() }),
  };
  if (next.displayName === "") throw new MethodError("invalid_params", "displayName must not be blank");
  const appearance = withTransaction(db, () => {
    if (same(readAppearance(db, params.bot), next)) return next;
    if (Object.keys(next).length === 1) {
      db.prepare("DELETE FROM client_prefs_appearance WHERE bot_id = ?").run(params.bot);
    } else {
      db.prepare(
        `INSERT INTO client_prefs_appearance (bot_id, avatar_id, color_slot, display_name) VALUES (?, ?, ?, ?)
         ON CONFLICT (bot_id) DO UPDATE SET
           avatar_id = excluded.avatar_id, color_slot = excluded.color_slot, display_name = excluded.display_name`,
      ).run(params.bot, next.avatarId ?? null, next.colorSlot ?? null, next.displayName ?? null);
    }
    appendEvent(db, { type: "prefs", ref: `${APPEARANCE_REF}${params.bot}`, createdAt: now });
    return readAppearance(db, params.bot);
  });
  remember(db, params.key);
  return appearance;
}

export function parsePrefsRef(ref: string): PrefsRef | null {
  if (ref === "pins" || ref === "groups") return { change: ref };
  if (ref.startsWith(APPEARANCE_REF) && ref.length > APPEARANCE_REF.length) {
    return { change: "appearance", bot: ref.slice(APPEARANCE_REF.length) };
  }
  return null;
}

function assertGroup(group: BotGroup): void {
  assertUnique(group.memberIds, `member of group ${group.id}:`);
  if (!group.memberIds.includes(group.coordinatorId)) {
    throw new MethodError("invalid_params", `group ${group.id} must include its coordinator ${group.coordinatorId}`);
  }
  if (group.name.trim() === "") throw new MethodError("invalid_params", `group ${group.id} needs a name`);
}

function assertUnique(ids: readonly string[], what: string): void {
  const seenIds = new Set<string>();
  for (const value of ids) {
    if (seenIds.has(value)) throw new MethodError("invalid_params", `${what} ${value} is listed twice`);
    seenIds.add(value);
  }
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function seen(db: DatabaseSync, key: string): boolean {
  return prefsKeys.get(db)?.has(key) === true;
}

function remember(db: DatabaseSync, key: string): void {
  const keys = prefsKeys.get(db) ?? new Map<string, true>();
  if (!prefsKeys.has(db)) prefsKeys.set(db, keys);
  if (keys.size >= KEY_LIMIT && !keys.has(key)) {
    const oldest = keys.keys().next().value;
    if (oldest !== undefined) keys.delete(oldest);
  }
  keys.set(key, true);
}
