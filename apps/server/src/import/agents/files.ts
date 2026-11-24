import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { writeBotFile } from "../../bots/files.js";
import { errorCode } from "../../daemon/errors.js";
import { FILE_MODE } from "../../daemon/paths.js";
import { containsSecret } from "../../tools/redact.js";
import type { CountSkip } from "../model.js";
import { dataPath, makePrivateDir } from "./stage.js";
import type { AgentRecord, LandingPart, PlannedCopy } from "./registry.js";

export interface FileCandidate {
  /** Path relative to the source root, with `/` separators. */
  readonly sourcePath: string;
  /** Path under `memory/imported/<source>/`. */
  readonly relativePath: string;
  readonly bytes: Buffer;
}

export interface FileLanding extends LandingPart {
  readonly copies: readonly PlannedCopy[];
}

export function emptyFileLanding(): FileLanding {
  return { source: 0, imported: 0, skipped: [], records: [], copies: [] };
}

export function planFileCopies(input: {
  readonly dataDir: string;
  readonly botId: string;
  readonly source: string;
  readonly deviceId: string;
  readonly folder: string;
  readonly files: readonly FileCandidate[];
}): FileLanding {
  const skipped: CountSkip[] = [];
  const records: AgentRecord[] = [];
  const copies: PlannedCopy[] = [];
  let imported = 0;
  const ordered = [...input.files].sort((left, right) => left.sourcePath.localeCompare(right.sourcePath));
  for (const file of ordered) {
    const outcome = planOne(input, file);
    if (outcome.imported) imported += 1;
    if (outcome.skipped !== null) skipped.push(outcome.skipped);
    if (outcome.record !== null) records.push(outcome.record);
    if (outcome.copy !== null) copies.push(outcome.copy);
  }
  return { source: ordered.length, imported, skipped, records, copies };
}

export async function writePlannedCopies(dataDir: string, copies: readonly PlannedCopy[]): Promise<void> {
  for (const copy of copies) {
    const botId = copy.botId;
    const botPath = copy.botPath;
    if (botId !== undefined && botPath !== undefined) {
      const text = copy.bytes.toString("utf8");
      await writeBotFile(dataDir, botId, botPath, text, undefined);
      continue;
    }
    await writeDataBytes(dataDir, copy.destination, copy.bytes);
  }
}

interface OneFile {
  readonly imported: boolean;
  readonly skipped: CountSkip | null;
  readonly record: AgentRecord | null;
  readonly copy: PlannedCopy | null;
}

function planOne(
  input: {
    readonly dataDir: string;
    readonly botId: string;
    readonly source: string;
    readonly deviceId: string;
    readonly folder: string;
  },
  file: FileCandidate,
): OneFile {
  const none: OneFile = { imported: false, skipped: null, record: null, copy: null };
  if (!isSafeRelative(file.sourcePath) || !isSafeRelative(file.relativePath)) {
    return { ...none, skipped: { kind: "file", item: file.sourcePath, reason: "not text" } };
  }
  if (!isTextExtension(file.sourcePath)) {
    return { ...none, skipped: { kind: "file", item: file.sourcePath, reason: "not text" } };
  }
  const text = textBytes(file.bytes);
  if (text === null) return { ...none, skipped: { kind: "file", item: file.sourcePath, reason: "not text" } };
  if (containsSecret(text)) return { ...none, skipped: { kind: "secret", item: file.sourcePath, reason: "withheld" } };

  const botPath = `memory/imported/${input.source}/${file.relativePath}`;
  const destination = `bots/${input.botId}/${botPath}`;
  const sourceId = `${input.source}:${input.deviceId}:${file.sourcePath}`;
  const existing = destinationState(dataPath(input.dataDir, destination));
  if (existing.kind === "file" && existing.bytes.equals(file.bytes)) {
    return {
      imported: true,
      skipped: null,
      record: { kind: "file", sourceId, rowId: destination },
      copy: null,
    };
  }
  if (existing.kind === "absent") {
    return {
      imported: true,
      skipped: null,
      record: { kind: "file", sourceId, rowId: destination },
      copy: { destination, bytes: file.bytes, botId: input.botId, botPath },
    };
  }
  const conflict = `${input.folder}/files/${file.sourcePath}`;
  const conflictState = destinationState(dataPath(input.dataDir, conflict));
  const copy =
    conflictState.kind === "file" && conflictState.bytes.equals(file.bytes) ? null : { destination: conflict, bytes: file.bytes };
  return {
    imported: false,
    skipped: { kind: "file", item: file.sourcePath, reason: "left in place" },
    record: { kind: "file", sourceId, rowId: conflict },
    copy,
  };
}

function isTextExtension(relativePath: string): boolean {
  const name = relativePath.slice(relativePath.lastIndexOf("/") + 1).toLowerCase();
  return name.endsWith(".md") || name.endsWith(".txt");
}

export function isRealDirectory(absolute: string): boolean {
  try {
    const info = lstatSync(absolute);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return false;
    throw error;
  }
}

export function readRegularBytes(absolute: string): Buffer | null {
  try {
    const info = lstatSync(absolute);
    if (info.isSymbolicLink() || !info.isFile()) return null;
    return readFileSync(absolute);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

export function directoryNames(absolute: string): string[] {
  if (!isRealDirectory(absolute)) return [];
  const names: string[] = [];
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    names.push(entry.name);
  }
  names.sort((left, right) => left.localeCompare(right));
  return names;
}

export function textBytes(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) return null;
  return text;
}

function isSafeRelative(relativePath: string): boolean {
  if (relativePath.length === 0 || relativePath.startsWith("/") || relativePath.includes("\\") || relativePath.includes("\0")) {
    return false;
  }
  return relativePath.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

type DestinationState =
  | { readonly kind: "absent" }
  | { readonly kind: "other" }
  | { readonly kind: "file"; readonly bytes: Buffer };

function destinationState(absolute: string): DestinationState {
  let info;
  try {
    info = lstatSync(absolute);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { kind: "absent" };
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile()) return { kind: "other" };
  return { kind: "file", bytes: readFileSync(absolute) };
}

async function writeDataBytes(dataDir: string, relativePath: string, bytes: Buffer): Promise<void> {
  const absolute = dataPath(dataDir, relativePath);
  const existing = destinationState(absolute);
  if (existing.kind === "file" && existing.bytes.equals(bytes)) return;
  const slash = relativePath.lastIndexOf("/");
  if (slash <= 0) throw new Error("refusing a file path outside the data directory");
  await makePrivateDir(dataDir, relativePath.slice(0, slash));
  const temporary = join(dirname(absolute), `.${basename(absolute)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { mode: FILE_MODE });
    await chmod(temporary, FILE_MODE);
    await rename(temporary, absolute);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  await chmod(absolute, FILE_MODE);
}
