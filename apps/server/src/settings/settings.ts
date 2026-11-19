import type { DatabaseSync } from "node:sqlite";
import {
  effort,
  filePath,
  id,
  parse,
  permissionMode,
  type Params,
  type PermissionMode,
  type Schema,
  type Settings,
} from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";

const KEY_LIMIT = 256;
const updateKeys = new WeakMap<DatabaseSync, Map<string, true>>();

export function readSettings(db: DatabaseSync): Settings {
  const rows = db.prepare("SELECT key, value FROM settings WHERE key IN ('permission', 'effort', 'device', 'folder')").all();
  const raw = new Map<string, unknown>();
  for (const row of rows) raw.set(text(row, "key"), JSON.parse(text(row, "value")) as unknown);
  return {
    permission: readMode(raw.get("permission")),
    effort: readNullable(effort, raw.get("effort")),
    device: readNullable(id, raw.get("device")),
    folder: readNullable(filePath, raw.get("folder")),
  };
}

export function updateSettings(db: DatabaseSync, params: Params<"settings.update">, now: string): Settings {
  if (updateKeys.get(db)?.has(params.key)) return readSettings(db);
  if (params.permission === "full" && params.confirm !== "full-access") {
    throw new MethodError("confirmation_required", "Full access needs confirm: full-access");
  }
  const settings = withTransaction(db, () => {
    if (params.device !== undefined && params.device !== null) assertDevice(db, params.device);
    const current = readSettings(db);
    const next: Settings = {
      permission: params.permission ?? current.permission,
      effort: params.effort === undefined ? current.effort : params.effort,
      device: params.device === undefined ? current.device : params.device,
      folder: params.folder === undefined ? current.folder : params.folder,
    };
    let changed = false;
    if (params.permission !== undefined && params.permission !== current.permission) {
      writeKey(db, "permission", next.permission);
      changed = true;
    }
    if (params.effort !== undefined && params.effort !== current.effort) {
      writeKey(db, "effort", next.effort);
      changed = true;
    }
    if (params.device !== undefined && params.device !== current.device) {
      writeKey(db, "device", next.device);
      changed = true;
    }
    if (params.folder !== undefined && params.folder !== current.folder) {
      writeKey(db, "folder", next.folder);
      changed = true;
    }
    if (changed) appendEvent(db, { type: "settings", ref: "defaults", createdAt: now });
    return readSettings(db);
  });
  remember(db, params.key);
  return settings;
}

function readMode(value: unknown): PermissionMode {
  const parsed = parse(permissionMode, value);
  return parsed.ok ? parsed.value : "guarded";
}

function readNullable<T>(schema: Schema<T>, value: unknown): T | null {
  if (value === undefined || value === null) return null;
  const parsed = parse(schema, value);
  return parsed.ok ? parsed.value : null;
}

function writeKey(db: DatabaseSync, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(key, JSON.stringify(value));
}

function assertDevice(db: DatabaseSync, deviceId: string): void {
  const row = db.prepare("SELECT 1 FROM devices WHERE id = ? AND revoked_at IS NULL").get(deviceId);
  if (row === undefined) throw new MethodError("not_found", `no device ${deviceId}`);
}

function remember(db: DatabaseSync, key: string): void {
  const keys = updateKeys.get(db) ?? new Map<string, true>();
  if (!updateKeys.has(db)) updateKeys.set(db, keys);
  if (keys.size >= KEY_LIMIT && !keys.has(key)) {
    const oldest = keys.keys().next().value;
    if (oldest !== undefined) keys.delete(oldest);
  }
  keys.set(key, true);
}
