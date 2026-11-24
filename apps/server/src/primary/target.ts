import { existsSync } from "node:fs";
import { chmod, mkdir, rm, statfs, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PROTOCOL_VERSION } from "@chaeyn/maru-protocol";
import { errorCode } from "../daemon/errors.js";
import {
  DATABASE_FILENAME,
  DIRECTORY_MODE,
  FILE_MODE,
} from "../daemon/paths.js";
import { SCHEMA_VERSION } from "../db/schema.js";
import { joinFile } from "../join/files.js";
import { runCommand, type CommandRunner } from "../secrets/command.js";
import { arrivalFile, arriveStage, readArrival, STAGE_KEY } from "./arrival.js";
import { moveKeyToPem, newMoveKey } from "./seal.js";

/** What the data directory on the target holds now. Only `primary` stops a move: that data is never overwritten. */
export type Holding = "nothing" | "empty" | "joined" | "held" | "primary";

/** A sealing source that works with nobody at the keyboard, or `none`. */
export type UnattendedSealing = "systemd" | "keychain" | "none";

/** What the target reports to the source's check and to prepare (spec 0038, Check and Carry). */
export interface TargetFacts {
  readonly platform: string;
  readonly node: string;
  readonly tmux: string | null;
  readonly freeBytes: number;
  readonly protocol: number;
  readonly schema: number;
  readonly sealing: UnattendedSealing;
  readonly holds: Holding;
}

export interface Prepared extends TargetFacts {
  /** The target's X25519 key for this move, raw in base64url. */
  readonly publicKey: string;
}

export interface ProbeInput {
  readonly dataDir: string;
  readonly platform?: NodeJS.Platform;
  readonly run?: CommandRunner;
}

/** Changes nothing. */
export async function probeTarget(input: ProbeInput): Promise<TargetFacts> {
  const platform = input.platform ?? process.platform;
  const run = input.run ?? runCommand;
  return {
    platform,
    node: process.versions.node,
    tmux: await tmuxVersion(run),
    freeBytes: await freeBytes(input.dataDir),
    protocol: PROTOCOL_VERSION,
    schema: SCHEMA_VERSION,
    sealing: await sealing(platform, run),
    holds: holding(input.dataDir),
  };
}

/**
 * Makes `<data directory>.arrive` (mode 0700) with a new X25519 key in it and
 * reports the facts and the public key. A second run replaces the stage.
 */
export async function prepareArrival(input: ProbeInput): Promise<Prepared> {
  const facts = await probeTarget(input);
  const stage = arriveStage(input.dataDir);
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { mode: DIRECTORY_MODE, recursive: true });
  await chmod(stage, DIRECTORY_MODE);
  const key = newMoveKey();
  await writeFile(join(stage, STAGE_KEY), moveKeyToPem(key.privateKey), {
    mode: FILE_MODE,
  });
  return { ...facts, publicKey: key.publicKey };
}

export function holding(dataDir: string): Holding {
  if (readArrival(arrivalFile(dataDir))?.held === true) return "held";
  if (existsSync(joinFile(dataDir))) return "joined";
  const database = join(dataDir, DATABASE_FILENAME);
  if (!existsSync(database)) return existsSync(dataDir) ? "empty" : "nothing";
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const row = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM bots) + (SELECT COUNT(*) FROM conversations)
           + (SELECT COUNT(*) FROM accounts) AS n`,
      )
      .get();
    return row?.n === 0 ? "empty" : "primary";
  } finally {
    db.close();
  }
}

async function tmuxVersion(run: CommandRunner): Promise<string | null> {
  try {
    const result = await run("tmux", ["-V"]);
    if (result.status !== 0) return null;
    return /(\d+\.\d+[a-z]?)/.exec(result.stdout.toString("utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

async function sealing(
  platform: string,
  run: CommandRunner,
): Promise<UnattendedSealing> {
  if (platform === "darwin") return "keychain";
  if (platform !== "linux") return "none";
  try {
    const result = await run("systemctl", ["--user", "show-environment"]);
    return result.status === 0 ? "systemd" : "none";
  } catch {
    return "none";
  }
}

async function freeBytes(dataDir: string): Promise<number> {
  for (let path = dataDir; ; path = dirname(path)) {
    try {
      const stats = await statfs(path);
      return stats.bavail * stats.bsize;
    } catch (error) {
      if (errorCode(error) !== "ENOENT" || dirname(path) === path) throw error;
    }
  }
}
