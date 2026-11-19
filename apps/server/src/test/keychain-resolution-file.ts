import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Resolution log for one vitest process. The config stamps this into the test
 * environment; workers must not recompute it, because their pid differs.
 */
export function keychainResolutionFile(): string {
  return join(tmpdir(), `maru-keychain-resolutions-${String(process.pid)}`);
}
