import type { Reach } from "@chaeyn/maru-protocol";
import { DaemonError } from "../daemon/errors.js";
import { readDeviceKey, readJoin, writeJoin } from "../join/files.js";
import { reachText } from "../join/primary.js";
import { checkReach, type DialReach } from "./dial.js";
import type { TargetService } from "./receive.js";

/**
 * `maru primary follow <reach>` on a joined device: checks that the reach
 * answers a `hello` from this device's key, rewrites `join.json`, and
 * restarts the joined service. The device key and id stay. Returns the new
 * primary as `join.json` names it.
 */
export async function followPrimary(input: {
  readonly dataDir: string;
  readonly reach: Reach;
  readonly service: TargetService;
  readonly dial?: DialReach;
}): Promise<string> {
  const record = await readJoin(input.dataDir);
  if (record === null)
    throw new DaemonError(
      "refused",
      "this computer is not a joined device. maru primary follow runs on a joined device.",
    );
  const privateKey = await readDeviceKey(input.dataDir, record.publicKey);
  await checkReach(
    input.reach,
    { device: record.device, privateKey },
    input.dial,
  );
  const primary = reachText(input.reach);
  await input.service.stop();
  await writeJoin(input.dataDir, { ...record, primary, reach: input.reach });
  await input.service.start();
  return primary;
}
