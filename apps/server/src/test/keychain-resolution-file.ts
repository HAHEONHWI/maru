import { tmpdir } from "node:os";
import { join } from "node:path";

export function keychainResolutionFile(): string {
  return join(tmpdir(), `maru-keychain-resolutions-${String(process.pid)}`);
}
