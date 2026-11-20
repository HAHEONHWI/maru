import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Attachment } from "@chaeyn/maru-protocol";
import { int, text, textOrNull } from "../db/rows.js";
import { DIRECTORY_MODE, FILE_MODE } from "../daemon/paths.js";
import { MethodError } from "../protocol/errors.js";

/** Tunnel limit from PRODUCT.md §5.1. One upload larger than this is refused. */
export const MEDIA_LIMIT_BYTES = 100 * 1024 * 1024;

const SHA256_ID = /^[0-9a-f]{64}$/;

export interface MediaRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly conversationId: string | null;
}

export interface StoredMedia extends MediaRow {
  readonly created: boolean;
}

export class MediaLimitError extends Error {
  constructor() {
    super("upload is over the limit");
    this.name = "MediaLimitError";
  }
}

export function isMediaId(id: string): boolean {
  return SHA256_ID.test(id);
}

export function mediaPath(dataDir: string, id: string): string {
  return join(resolve(dataDir), "media", id.slice(0, 2), id);
}

export function mediaLabel(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > 200 || hasControl(trimmed)) {
    throw new MethodError("invalid_params", `${field} must be 1 to 200 characters`);
  }
  return trimmed;
}

export function mediaTypeOf(header: string | undefined): string {
  const type = header?.split(";")[0]?.trim() ?? "";
  return mediaLabel(type, "type");
}

export function readMedia(db: DatabaseSync, id: string): MediaRow | null {
  const row = db.prepare("SELECT id, name, type, size, conversation_id FROM media WHERE id = ?").get(id);
  if (row === undefined) return null;
  return {
    id: text(row, "id"),
    name: text(row, "name"),
    type: text(row, "type"),
    size: int(row, "size"),
    conversationId: textOrNull(row, "conversation_id"),
  };
}

export function bindAttachments(
  db: DatabaseSync,
  conversationId: string,
  attachments: readonly Attachment[],
): Attachment[] {
  const bound: Attachment[] = [];
  for (const attachment of attachments) {
    const row = readMedia(db, attachment.media);
    if (row === null) throw new MethodError("not_found", `no media ${attachment.media}`);
    if (row.name !== attachment.name || row.type !== attachment.type || row.size !== attachment.size) {
      throw new MethodError("invalid_params", "attachment does not match the stored media");
    }
    if (row.conversationId === null) {
      db.prepare("UPDATE media SET conversation_id = ? WHERE id = ? AND conversation_id IS NULL").run(
        conversationId,
        row.id,
      );
    }
    bound.push({ media: row.id, name: row.name, type: row.type, size: row.size });
  }
  return bound;
}

export async function storeStream(input: {
  db: DatabaseSync;
  dataDir: string;
  body: AsyncIterable<Uint8Array | string>;
  name: string;
  type: string;
  now: string;
  limit?: number;
}): Promise<StoredMedia> {
  const name = mediaLabel(input.name, "name");
  const type = mediaLabel(input.type, "type");
  const limit = input.limit ?? MEDIA_LIMIT_BYTES;
  const root = join(resolve(input.dataDir), "media");
  const temp = join(root, "tmp", randomUUID());
  await mkdir(dirname(temp), { recursive: true, mode: DIRECTORY_MODE });
  await chmod(root, DIRECTORY_MODE);
  await chmod(dirname(temp), DIRECTORY_MODE);

  const hash = createHash("sha256");
  let size = 0;
  let over = false;
  let handle: FileHandle | undefined;
  try {
    handle = await open(temp, "wx", FILE_MODE);
    await chmod(temp, FILE_MODE);
    for await (const chunk of input.body) {
      const buffer = asBuffer(chunk);
      size += buffer.length;
      if (size > limit) {
        over = true;
        break;
      }
      hash.update(buffer);
      await handle.write(buffer);
    }
    await handle.close();
    handle = undefined;
    if (over) {
      await rm(temp, { force: true });
      throw new MediaLimitError();
    }
    const id = hash.digest("hex");
    const existing = readMedia(input.db, id);
    if (existing !== null) {
      await rm(temp, { force: true });
      return { ...existing, created: false };
    }
    return await place(input.db, input.dataDir, temp, id, name, type, size, input.now);
  } catch (error) {
    if (handle !== undefined) await closeQuietly(handle);
    if (!(error instanceof MediaLimitError)) await removeQuietly(temp);
    throw error;
  }
}

export async function storeBytes(input: {
  db: DatabaseSync;
  dataDir: string;
  bytes: Buffer;
  name: string;
  type: string;
  now: string;
  limit?: number;
}): Promise<StoredMedia> {
  return storeStream({
    db: input.db,
    dataDir: input.dataDir,
    body: single(input.bytes),
    name: input.name,
    type: input.type,
    now: input.now,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
}

async function* single(bytes: Buffer): AsyncIterable<Uint8Array> {
  yield bytes;
}

async function place(
  db: DatabaseSync,
  dataDir: string,
  temp: string,
  id: string,
  name: string,
  type: string,
  size: number,
  now: string,
): Promise<StoredMedia> {
  const dest = mediaPath(dataDir, id);
  await mkdir(dirname(dest), { recursive: true, mode: DIRECTORY_MODE });
  await chmod(dirname(dest), DIRECTORY_MODE);
  if (await fileExists(dest)) {
    await rm(temp, { force: true });
  } else {
    try {
      await rename(temp, dest);
    } catch (error) {
      if (!(await fileExists(dest))) throw error;
      await rm(temp, { force: true });
    }
    await chmod(dest, FILE_MODE);
  }
  try {
    db.prepare("INSERT INTO media (id, name, type, size, conversation_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)").run(
      id,
      name,
      type,
      size,
      now,
    );
    return { id, name, type, size, conversationId: null, created: true };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const row = readMedia(db, id);
    if (row === null) throw error;
    return { ...row, created: false };
  }
}

function asBuffer(chunk: Uint8Array | string): Buffer {
  if (typeof chunk === "string") return Buffer.from(chunk);
  return Buffer.from(chunk.subarray(0));
}

function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

async function closeQuietly(handle: FileHandle): Promise<void> {
  try {
    await handle.close();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}

async function removeQuietly(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return false;
  }
}

function isUnique(error: unknown): boolean {
  return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}
