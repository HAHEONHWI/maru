import { spawn } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DaemonError } from "../daemon/errors.js";
import {
  CONFIG_FILENAME,
  DATABASE_FILENAME,
  DIRECTORY_MODE,
} from "../daemon/paths.js";
import { readPrimary } from "../devices/devices.js";
import {
  fileExists,
  readJoin,
  writeDeviceKey,
  writeJoin,
  type JoinRecord,
} from "../join/files.js";
import { reachText } from "../join/primary.js";
import type { TargetService } from "./receive.js";
import { joinedKeyFile, moveRecordFile, readMoveRecord } from "./record.js";

/** Where the old main device keeps its data after the hand-over, for Go back. */
export function movedCopy(dataDir: string): string {
  return `${resolve(dataDir)}.moved`;
}

/**
 * `maru primary retire`: the old main device becomes a joined device of the
 * new one. It stops the service, keeps the data directory as the copy, writes
 * a joined data directory with the reach and the key from the carry, and
 * starts the joined service. The old sealing key stays for Go back. Safe to
 * repeat: each step reads what is on disk first.
 */
export async function retireSource(input: {
  readonly dataDir: string;
  readonly service: TargetService;
}): Promise<JoinRecord> {
  const dataDir = resolve(input.dataDir);
  const record = readMoveRecord(moveRecordFile(dataDir));
  if (record?.phase !== "handed-over")
    throw new DaemonError(
      "refused",
      "this computer has not handed over the main device",
    );
  await input.service.stop();
  const copy = movedCopy(dataDir);
  if (!(await fileExists(copy))) await rename(dataDir, copy);
  const joined =
    (await readJoin(dataDir)) ??
    (await writeJoined(dataDir, copy, record.reach));
  await rm(joinedKeyFile(dataDir), { force: true });
  await input.service.start();
  return joined;
}

async function writeJoined(
  dataDir: string,
  copy: string,
  reach: Parameters<typeof reachText>[0],
): Promise<JoinRecord> {
  const privateKey = createPrivateKey(
    await readFile(joinedKeyFile(dataDir), "utf8"),
  );
  const publicKey = privateKey.export({ format: "jwk" }).x;
  if (typeof publicKey !== "string")
    throw new DaemonError("internal", "the joined key has no public part");
  const db = new DatabaseSync(join(copy, DATABASE_FILENAME), {
    readOnly: true,
  });
  let device: string | null;
  try {
    device = readPrimary(db);
  } finally {
    db.close();
  }
  if (device === null)
    throw new DaemonError("internal", "the copy names no primary device");
  await mkdir(dataDir, { recursive: true, mode: DIRECTORY_MODE });
  // The same port, so an app that dials this computer gets the moved answer.
  if (await fileExists(join(copy, CONFIG_FILENAME)))
    await copyFile(join(copy, CONFIG_FILENAME), join(dataDir, CONFIG_FILENAME));
  await writeDeviceKey(dataDir, privateKey);
  const joined: JoinRecord = {
    primary: reachText(reach),
    reach,
    device,
    publicKey,
    lastSeq: null,
  };
  await writeJoin(dataDir, joined);
  return joined;
}

/**
 * Starts `maru primary retire` so that it outlives the daemon it stops. On
 * Linux it runs as its own transient user unit, because stopping the service
 * ends every process in the service's group.
 */
export function startRetire(options: {
  readonly dataDir: string;
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  readonly execPath: string;
  readonly scriptPath: string;
}): void {
  const command = [options.execPath, options.scriptPath, "primary", "retire"];
  const env = { ...options.env, MARU_HOME: resolve(options.dataDir) };
  const child =
    options.platform === "linux"
      ? spawn(
          "systemd-run",
          [
            "--user",
            "--collect",
            "--quiet",
            `--setenv=MARU_HOME=${env.MARU_HOME}`,
            ...command,
          ],
          { detached: true, stdio: "ignore", env },
        )
      : spawn(command[0] ?? "", command.slice(1), {
          detached: true,
          stdio: "ignore",
          env,
        });
  child.on("error", () => undefined);
  child.unref();
}
