import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Device, Move } from "@chaeyn/maru-protocol";
import { DaemonError } from "../daemon/errors.js";
import { FILE_MODE } from "../daemon/paths.js";
import { readPrimary } from "../devices/devices.js";
import { newDeviceKey } from "../join/files.js";
import type { SecretStore } from "../secrets/store.js";
import { countData, writeBundle } from "./bundle.js";
import { joinedKeyFile } from "./record.js";
import { sealEntries } from "./seal.js";
import type { Prepared, TargetFacts } from "./target.js";

/** The target side of a move, as the source drives it: over ssh, or in a test in-process. */
export interface CarryTarget {
  readonly probe: () => Promise<TargetFacts>;
  readonly prepare: (move: string) => Promise<Prepared>;
  /** Runs receive on the target, which pulls `path` from the source's loopback `port` with `token`. */
  readonly receive: (request: {
    readonly move: string;
    readonly port: number;
    readonly path: string;
    readonly token: string;
  }) => Promise<void>;
}

/** The carry target for a device, or null when Maru cannot carry to that kind of device yet. */
export type CarryTargets = (device: Device) => CarryTarget | null;

function bundlePath(move: string): string {
  return `/move/${move}/bundle`;
}

/** The one bundle the source serves at `GET /move/<id>/bundle`, with a one-time token. */
export class BundleOffer {
  #offer: {
    readonly move: string;
    readonly file: string;
    readonly hash: Buffer;
  } | null = null;

  offer(move: string, file: string): string {
    const token = randomBytes(32).toString("base64url");
    this.#offer = { move, file, hash: digest(token) };
    return token;
  }

  /** The bundle file for a matching move and token. The token works once. */
  take(move: string, token: string): string | null {
    const offer = this.#offer;
    if (offer?.move !== move || !timingSafeEqual(offer.hash, digest(token)))
      return null;
    this.#offer = null;
    return offer.file;
  }

  has(move: string): boolean {
    return this.#offer?.move === move;
  }

  withdraw(): void {
    this.#offer = null;
  }
}

export interface CarrySource {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly secrets: SecretStore;
  readonly port: () => number;
  readonly bundle: BundleOffer;
}

/**
 * The Carry step on the source (spec 0038): prepare the target, write the
 * bundle with the secrets sealed for the target's key, and let the target pull
 * it once. Secrets carry only when the target can seal them unattended.
 */
export async function carryMove(
  source: CarrySource,
  move: Move,
  target: CarryTarget,
  withoutSecrets: boolean,
): Promise<void> {
  const prepared = await target.prepare(move.id);
  if (prepared.holds === "primary")
    throw new DaemonError(
      "refused",
      `${move.target.name} already holds a main device with its own data`,
    );
  const sealed =
    prepared.sealing === "none"
      ? null
      : sealEntries(
          await readEntries(source.secrets),
          prepared.publicKey,
          move.id,
        );
  if (
    sealed === null &&
    !withoutSecrets &&
    (await source.secrets.ids()).length > 0
  )
    throw new DaemonError(
      "refused",
      `${move.target.name} cannot seal secrets unattended, and the move was not started without them`,
    );
  const primary = readPrimary(source.db);
  if (primary === null) throw new DaemonError("internal", "no primary device");
  const file = `${resolve(source.dataDir)}.move.bundle`;
  await writeBundle({
    dataDir: source.dataDir,
    file,
    manifest: {
      version: 1,
      move,
      counts: countData(source.db, source.dataDir),
      source: { device: primary, publicKey: await joinedKey(source.dataDir) },
      sealKey: sealed?.publicKey ?? null,
    },
    sealed: sealed?.blob ?? null,
  });
  try {
    const token = source.bundle.offer(move.id, file);
    await target.receive({
      move: move.id,
      port: source.port(),
      path: bundlePath(move.id),
      token,
    });
  } finally {
    source.bundle.withdraw();
    await rm(file, { force: true });
  }
}

async function readEntries(secrets: SecretStore): Promise<Map<string, string>> {
  const entries = new Map<string, string>();
  for (const id of await secrets.ids()) {
    const value = await secrets.get(id);
    if (value !== null) entries.set(id, value);
  }
  return entries;
}

/**
 * The key the source will use as a joined device after the hand-over. The
 * private part waits beside the data directory, like the move record.
 */
async function joinedKey(dataDir: string): Promise<string> {
  const key = newDeviceKey();
  await writeFile(
    joinedKeyFile(dataDir),
    key.privateKey.export({ format: "pem", type: "pkcs8" }),
    { mode: FILE_MODE },
  );
  return key.publicKey;
}

function digest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}
