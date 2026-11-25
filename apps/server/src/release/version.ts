import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let cached: string | null = null;

/** The version in `apps/server/package.json`. The same path works from `src/` and from `dist/`. */
export function serverVersion(): string {
  if (cached !== null) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const raw: unknown = JSON.parse(readFileSync(join(here, "..", "..", "package.json"), "utf8"));
  if (typeof raw !== "object" || raw === null || !("version" in raw) || typeof raw.version !== "string") {
    throw new Error("server package.json has no version");
  }
  cached = raw.version;
  return cached;
}
