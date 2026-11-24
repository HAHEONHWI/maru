import { rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DATABASE_FILENAME } from "../daemon/paths.js";
import { DaemonError } from "../daemon/errors.js";
import { openDatabase } from "../db/database.js";
import { fileExists, readDeviceKey, readJoin } from "../join/files.js";
import type { CommandRunner } from "../secrets/command.js";
import { CREDENTIAL_NAME, KEYCHAIN_ACCOUNT } from "../secrets/names.js";
import { sealingCredentialFile } from "../service/install.js";
import { connectAs, dialReach, type DialReach } from "./dial.js";
import type { TargetService } from "./receive.js";
import {
  moveRecordFile,
  readMoveRecord,
  writeMoveRecord,
  type MoveRecord,
} from "./record.js";
import { movedCopy } from "./retire.js";

/** `security` exits with this when the Keychain has no such item. */
const KEYCHAIN_NOT_FOUND = 44;

/** The move this computer handed over, while its copy is still kept. */
function keptMove(dataDir: string): MoveRecord {
  const record = readMoveRecord(moveRecordFile(dataDir));
  if (record?.phase !== "handed-over")
    throw new DaemonError(
      "refused",
      "this computer has not handed over the main device",
    );
  return record;
}

export function notToldText(record: MoveRecord): string {
  return `${record.target.name} could not be told to stop. If it still runs, it keeps acting as a main device. Stop Maru there first.`;
}

/**
 * `maru primary back` on the old main device (spec 0038, Go back): tells the
 * target to stand down, stops the joined service, puts the copy back, writes
 * `reverted` and an audit row, and starts the primary service. The copy is as
 * of the lock, so work done on the target since then is lost.
 */
export async function goBack(input: {
  readonly dataDir: string;
  readonly service: TargetService;
  /** Asked when the target cannot be told to stand down. */
  readonly confirm: (question: string) => Promise<boolean>;
  readonly now?: () => Date;
  readonly dial?: DialReach;
}): Promise<MoveRecord> {
  const dataDir = resolve(input.dataDir);
  const record = keptMove(dataDir);
  const copy = movedCopy(dataDir);
  if (record.copyDeletedAt !== null || !(await fileExists(copy)))
    throw new DaemonError(
      "refused",
      "the copy of the old main device was deleted. Move again in the other direction instead.",
    );
  if (
    !(await tellTargetToStop(dataDir, record, input.dial)) &&
    !(await input.confirm(`${notToldText(record)} Go back anyway? [y/N] `))
  )
    throw new DaemonError("refused", "Not moved back.");
  await input.service.stop();
  await rm(dataDir, { recursive: true, force: true });
  await rename(copy, dataDir);
  const now = (input.now ?? (() => new Date()))().toISOString();
  audit(dataDir, now, "primary.back", record.target.device);
  const reverted: MoveRecord = { ...record, phase: "reverted" };
  writeMoveRecord(moveRecordFile(dataDir), reverted);
  await input.service.start();
  return reverted;
}

/** `primary.abandon` on the target, as the joined device this computer is now. */
async function tellTargetToStop(
  dataDir: string,
  record: MoveRecord,
  dial: DialReach = dialReach,
): Promise<boolean> {
  try {
    const joined = await readJoin(dataDir);
    if (joined === null) return false;
    const privateKey = await readDeviceKey(dataDir, joined.publicKey);
    const dialed = await dial(record.reach);
    try {
      const link = await connectAs(dialed.url, {
        device: joined.device,
        privateKey,
      });
      try {
        return (await link.call("primary.abandon", { move: record.id })).ok;
      } finally {
        await link.stop();
      }
    } finally {
      dialed.stop();
    }
  } catch {
    return false;
  }
}

export interface SealingKey {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly run: CommandRunner;
}

/**
 * `maru primary forget`, and the passing of `keepUntil`: deletes the copy and
 * the old sealing key. The record stays, so `moved` still answers. Safe to
 * repeat.
 */
export async function forgetCopy(input: {
  readonly dataDir: string;
  readonly sealingKey: SealingKey;
  readonly actor: string;
  readonly now?: () => Date;
}): Promise<MoveRecord> {
  const dataDir = resolve(input.dataDir);
  const record = keptMove(dataDir);
  if (record.copyDeletedAt !== null) return record;
  await rm(movedCopy(dataDir), { recursive: true, force: true });
  await deleteSealingKey(input.sealingKey);
  const now = (input.now ?? (() => new Date()))().toISOString();
  const forgotten: MoveRecord = { ...record, copyDeletedAt: now };
  writeMoveRecord(moveRecordFile(dataDir), forgotten);
  if (await fileExists(join(dataDir, DATABASE_FILENAME)))
    audit(dataDir, now, "primary.forget", record.target.device, input.actor);
  return forgotten;
}

/** Whether the copy is past `keepUntil` and still on disk. */
export function copyExpired(record: MoveRecord, now: Date): boolean {
  return (
    record.phase === "handed-over" &&
    record.copyDeletedAt === null &&
    record.keepUntil !== null &&
    Date.parse(record.keepUntil) <= now.getTime()
  );
}

async function deleteSealingKey(key: SealingKey): Promise<void> {
  if (key.platform === "darwin") {
    const result = await key.run("security", [
      "delete-generic-password",
      "-s",
      CREDENTIAL_NAME,
      "-a",
      KEYCHAIN_ACCOUNT,
    ]);
    if (result.status !== 0 && result.status !== KEYCHAIN_NOT_FOUND)
      throw new DaemonError(
        "refused",
        `the Keychain item ${CREDENTIAL_NAME} could not be deleted`,
      );
    return;
  }
  await rm(sealingCredentialFile(key.home, key.env), { force: true });
}

function audit(
  dataDir: string,
  time: string,
  action: string,
  target: string,
  actor = "local",
): void {
  const db = openDatabase(join(dataDir, DATABASE_FILENAME));
  try {
    db.prepare(
      "INSERT INTO audit (time, actor, action, target) VALUES (?, ?, ?, ?)",
    ).run(time, actor, action, target);
  } finally {
    db.close();
  }
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * On the joined daemon of the old main device: deletes the copy once
 * `keepUntil` has passed, at the start and then once a day. Returns the stop.
 */
export function startCopyExpiry(input: {
  readonly dataDir: string;
  readonly sealingKey: SealingKey;
  readonly fail: (message: string) => void;
}): () => void {
  const check = (): void => {
    void (async () => {
      const record = readMoveRecord(moveRecordFile(input.dataDir));
      if (record === null || !copyExpired(record, new Date())) return;
      await forgetCopy({ ...input, actor: "maru" });
    })().catch((error: unknown) => {
      input.fail(error instanceof Error ? error.message : "failed");
    });
  };
  check();
  const timer = setInterval(check, DAY_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
