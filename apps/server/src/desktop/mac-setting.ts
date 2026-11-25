import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type MacBackend = "cua-driver" | "aside";

export function macSettingsPath(dataDir: string): string {
  return join(dataDir, "desktop", "mac.json");
}

/** Missing file, `{ "aside": false }`, or an unknown value means cua-driver. `{ "aside": true }` migrates. */
export async function readBackend(dataDir: string): Promise<MacBackend> {
  try {
    const parsed = JSON.parse(await readFile(macSettingsPath(dataDir), "utf8")) as unknown;
    return backendOf(parsed);
  } catch {
    return "cua-driver";
  }
}

export async function writeBackend(dataDir: string, backend: MacBackend): Promise<void> {
  const dir = join(dataDir, "desktop");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = macSettingsPath(dataDir);
  const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temp, JSON.stringify({ backend }), { mode: 0o600 });
  await rename(temp, path);
}

/** `backend` wins. The old `aside` boolean is still accepted while the app updates. */
export function backendChoice(args: Record<string, unknown>): MacBackend | null {
  const backend = args["backend"];
  if (backend === "cua-driver" || backend === "aside") return backend;
  if (args["aside"] === true || args["aside"] === "true") return "aside";
  if (args["aside"] === false || args["aside"] === "false") return "cua-driver";
  return null;
}

function backendOf(value: unknown): MacBackend {
  const row = objectOf(value);
  if (row === null) return "cua-driver";
  if (row["backend"] === "aside" || row["backend"] === "cua-driver") return row["backend"];
  if (row["aside"] === true) return "aside";
  return "cua-driver";
}

function objectOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
