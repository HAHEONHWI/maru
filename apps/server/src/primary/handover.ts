import { createPrivateKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import type { Move, Result } from "@chaeyn/maru-protocol";
import { DaemonError } from "../daemon/errors.js";
import { readPrimary } from "../devices/devices.js";
import type { DeviceAsks } from "../join/ask.js";
import { connectAs, dialReach, type DialReach } from "./dial.js";
import type { MoveLock } from "./lock.js";
import { joinedKeyFile, type MoveRecord } from "./record.js";

export interface HandOverSource {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly move: MoveLock;
  readonly asks: DeviceAsks;
  /** Starts `maru primary retire` apart from this process, which retire stops. */
  readonly retire: () => void;
  readonly dial?: DialReach;
}

/**
 * The Hand over step on the source (spec 0038). Before the commit point a
 * failure throws and the caller cancels. After it, each step is safe to
 * repeat, and a restart runs this again from the record.
 */
export async function handOver(
  source: HandOverSource,
  move: Move,
): Promise<void> {
  const device = readPrimary(source.db);
  if (device === null) throw new DaemonError("internal", "no primary device");
  const privateKey = createPrivateKey(
    await readFile(joinedKeyFile(source.dataDir), "utf8"),
  );
  const dialed = await (source.dial ?? dialReach)(move.reach);
  try {
    const link = await connectAs(dialed.url, { device, privateKey });
    try {
      const status = await link.call("primary.status", {});
      // The link checked the result against the method's schema.
      const held = status.ok
        ? (status.result as Result<"primary.status">).move
        : null;
      if (held?.id !== move.id)
        throw new DaemonError(
          "refused",
          `${move.target.name} does not hold move ${move.id}`,
        );
      if (source.move.handedOver() === null)
        source.move.handOver(move.id, pairedKeys(source.db));
      const released = await link.call("primary.release", { move: move.id });
      if (!released.ok)
        throw new DaemonError(
          "refused",
          `${move.target.name} did not take over: ${released.error.message}`,
        );
    } finally {
      await link.stop();
    }
  } finally {
    dialed.stop();
  }
  await tellJoinedDevices(source, move);
  source.retire();
}

/** Every paired device key, so the old main device can answer `moved` to exactly these. */
function pairedKeys(db: DatabaseSync): MoveRecord["devices"] {
  return db
    .prepare(
      "SELECT id, public_key FROM devices WHERE public_key IS NOT NULL AND revoked_at IS NULL ORDER BY id",
    )
    .all()
    .map((row) => ({ id: String(row.id), publicKey: String(row.public_key) }));
}

/** Each online joined device follows an address by itself. One that is offline learns it from `moved`. */
async function tellJoinedDevices(
  source: HandOverSource,
  move: Move,
): Promise<void> {
  const address = move.reach.kind === "address" ? move.reach.url : null;
  const joined = source.db
    .prepare(
      "SELECT id FROM devices WHERE kind = 'joined' AND revoked_at IS NULL",
    )
    .all()
    .map((row) => String(row.id))
    .filter((id) => id !== move.target.device && source.asks.online(id));
  await Promise.allSettled(
    joined.map((id) =>
      source.asks.ask(id, "primary.moved", {
        name: move.target.name,
        address,
      }),
    ),
  );
}
