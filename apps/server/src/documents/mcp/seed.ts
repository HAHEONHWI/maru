import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { MethodError } from "../../protocol/errors.js";
import { installPlugin } from "../../plugins/install.js";

/** Set after the first attempt, so removing the plugin does not install it again. */
const SEEDED = "documents.plugin.seeded";

/**
 * Installs `plugins/documents` once, on the first start after the update that ships it.
 * A missing folder leaves the flag unset. A name conflict is recorded and not retried.
 */
export function seedDocumentsPlugin(db: DatabaseSync, dataDir: string, now: string, from: string = import.meta.url): void {
  if (flagSet(db)) return;
  const folder = shippedDocumentsPlugin(from);
  if (folder === null) return;
  try {
    installPlugin(db, dataDir, { key: "documents-plugin-seed", folder }, now, "local");
  } catch (error) {
    if (error instanceof MethodError && error.code === "conflict") {
      writeFlag(db);
      return;
    }
    throw error;
  }
  writeFlag(db);
}

export function shippedDocumentsPlugin(from: string = import.meta.url): string | null {
  let dir = dirname(fileURLToPath(from));
  for (let depth = 0; depth < 8; depth += 1) {
    const folder = join(dir, "plugins", "documents");
    if (existsSync(join(folder, "plugin.json"))) return folder;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function flagSet(db: DatabaseSync): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(SEEDED) as { value?: unknown } | undefined;
  return row !== undefined;
}

function writeFlag(db: DatabaseSync): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    SEEDED,
    "true",
  );
}
