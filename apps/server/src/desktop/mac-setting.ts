import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function macSettingsPath(dataDir: string): string {
  return join(dataDir, "desktop", "mac.json");
}

/** Missing file means Aside is off. */
export async function readAside(dataDir: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(await readFile(macSettingsPath(dataDir), "utf8")) as unknown;
    const row = objectOf(parsed);
    return row?.["aside"] === true;
  } catch {
    return false;
  }
}

export async function writeAside(dataDir: string, aside: boolean): Promise<void> {
  const dir = join(dataDir, "desktop");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = macSettingsPath(dataDir);
  const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temp, JSON.stringify({ aside }), { mode: 0o600 });
  await rename(temp, path);
}

/** CLI arguments arrive as strings. Anything else is "leave the flag unchanged". */
export function asideFlag(value: unknown): boolean | null {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return null;
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
