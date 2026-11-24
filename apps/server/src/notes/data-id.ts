import type { DatabaseSync } from "node:sqlite";

const DATA_ID_KEY = "data.id";

/** The random id of this data directory (spec 0040 §2.2). The migration inserts it. */
export function readDataId(db: DatabaseSync): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(DATA_ID_KEY);
  const value = row?.value;
  if (typeof value !== "string") throw new Error("data.id is missing");
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    throw new Error("data.id is missing");
  }
  if (typeof parsed !== "string" || parsed.length === 0) throw new Error("data.id is missing");
  return parsed;
}
