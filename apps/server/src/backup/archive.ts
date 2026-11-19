import { chmod, mkdir, open, writeFile, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, posix, relative, resolve, sep } from "node:path";

const BLOCK = 512;
const NAME_LENGTH = 100;
const PREFIX_LENGTH = 155;

export type ArchiveMember =
  | { readonly kind: "directory"; readonly path: string; readonly mode: number }
  | { readonly kind: "file"; readonly path: string; readonly mode: number; readonly source: string };

export async function writeArchive(file: string, members: readonly ArchiveMember[]): Promise<void> {
  const handle = await open(file, "w", 0o600);
  try {
    for (const member of members) {
      const stored = storedPath(member);
      if (member.kind === "directory") {
        await writeHeader(handle, stored, member.mode, 0, "directory");
        continue;
      }
      await writeMember(handle, stored, member.mode, member.source);
    }
    await writeFull(handle, Buffer.alloc(BLOCK * 2));
  } finally {
    await handle.close();
  }
}

export async function extractArchive(
  file: string,
  stage: string,
  skip: (relativePath: string) => boolean,
): Promise<void> {
  const handle = await open(file, "r");
  try {
    for (;;) {
      const header = await readBlock(handle);
      if (header === null || isZero(header)) return;
      if (readOctal(header, 148, 8) !== unsignedSum(header)) throw new Error("the archive header is invalid");
      const flag = header[156];
      if (flag === undefined) throw new Error("the archive header is invalid");
      const kind = entryKind(flag);
      const size = readOctal(header, 124, 12);
      const mode = readOctal(header, 100, 8) & 0o777;
      const relativePath = entryPath(header);
      if (relativePath === null || skip(relativePath)) {
        await discard(handle, size);
        continue;
      }
      const dest = destinationFor(stage, relativePath);
      if (kind === "directory") {
        await mkdir(dest, { recursive: true });
        await chmod(dest, mode);
        await discard(handle, size);
        continue;
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, await readBytes(handle, size), { mode });
      await chmod(dest, mode);
      const pad = padding(size);
      if (pad > 0) await discardExact(handle, pad);
    }
  } finally {
    await handle.close();
  }
}

async function writeMember(handle: FileHandle, path: string, mode: number, source: string): Promise<void> {
  const input = await open(source, "r");
  try {
    const info = await input.stat();
    if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size < 0) {
      throw new Error("archive member is not a file");
    }
    await writeHeader(handle, path, mode, info.size, "file");
    let left = info.size;
    const chunk = Buffer.alloc(Math.min(left, 64 * 1024));
    while (left > 0) {
      const { bytesRead } = await input.read(chunk, 0, Math.min(chunk.length, left), null);
      if (bytesRead === 0) throw new Error("the archive read stalled");
      await writeFull(handle, chunk.subarray(0, bytesRead));
      left -= bytesRead;
    }
    const pad = padding(info.size);
    if (pad > 0) await writeFull(handle, Buffer.alloc(pad));
  } finally {
    await input.close();
  }
}

function storedPath(member: ArchiveMember): string {
  const normalized = posix.normalize(member.path);
  if (
    normalized.length === 0 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    posix.isAbsolute(normalized)
  ) {
    throw new Error("archive path escapes the stage");
  }
  return member.kind === "directory" ? `${normalized}/` : normalized;
}

async function writeHeader(
  handle: FileHandle,
  path: string,
  mode: number,
  size: number,
  kind: "file" | "directory",
): Promise<void> {
  const header = Buffer.alloc(BLOCK);
  const split = splitUstar(path);
  writeField(header, 0, NAME_LENGTH, split.name);
  writeOctal(header, 100, 8, mode & 0o777);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header[156] = kind === "directory" ? 0x35 : 0x30;
  header[257] = 0x75;
  header[258] = 0x73;
  header[259] = 0x74;
  header[260] = 0x61;
  header[261] = 0x72;
  header[263] = 0x30;
  header[264] = 0x30;
  writeOctal(header, 329, 8, 0);
  writeOctal(header, 337, 8, 0);
  writeField(header, 345, PREFIX_LENGTH, split.prefix);
  writeChecksum(header, unsignedSum(header));
  await writeFull(handle, header);
}

function splitUstar(path: string): { readonly name: string; readonly prefix: string } {
  if (Buffer.byteLength(path) <= NAME_LENGTH) return { name: path, prefix: "" };
  for (let index = path.length - 1; index >= 0; index -= 1) {
    if (path[index] !== "/") continue;
    const prefix = path.slice(0, index);
    const name = path.slice(index + 1);
    if (
      prefix.length > 0 &&
      name.length > 0 &&
      Buffer.byteLength(prefix) <= PREFIX_LENGTH &&
      Buffer.byteLength(name) <= NAME_LENGTH
    ) {
      return { name, prefix };
    }
  }
  throw new Error("archive path is too long");
}

function writeField(buf: Buffer, offset: number, length: number, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > length) throw new Error("archive path is too long");
  bytes.copy(buf, offset);
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const digits = length - 1;
  const text = value.toString(8).padStart(digits, "0");
  if (text.length !== digits) throw new Error("archive field is too large");
  buf.write(text, offset, digits, "utf8");
  buf[offset + digits] = 0;
}

function writeChecksum(buf: Buffer, sum: number): void {
  const digits = sum.toString(8).padStart(6, "0");
  if (digits.length !== 6) throw new Error("archive checksum is too large");
  buf.write(digits, 148, 6, "utf8");
  buf[154] = 0;
  buf[155] = 0x20;
}

function unsignedSum(header: Buffer): number {
  let sum = 0;
  for (let index = 0; index < header.length; index += 1) {
    const byte = header[index];
    if (byte === undefined) throw new Error("the archive header is invalid");
    sum += index >= 148 && index < 156 ? 0x20 : byte;
  }
  return sum;
}

function readOctal(header: Buffer, offset: number, length: number): number {
  const raw = header.toString("utf8", offset, offset + length);
  const matched = /^[ \0]*([0-7]+)/.exec(raw);
  const digits = matched?.[1];
  if (digits === undefined) {
    if (raw.replaceAll("\0", "").trim().length === 0) return 0;
    throw new Error("the archive header is invalid");
  }
  const value = Number.parseInt(digits, 8);
  if (!Number.isSafeInteger(value)) throw new Error("the archive header is invalid");
  return value;
}

function entryKind(flag: number): "file" | "directory" {
  if (flag === 0 || flag === 0x30) return "file";
  if (flag === 0x35) return "directory";
  throw new Error("the archive entry is not a file or a directory");
}

function entryPath(header: Buffer): string | null {
  const name = fieldText(header, 0, NAME_LENGTH);
  const prefix = fieldText(header, 345, PREFIX_LENGTH);
  const combined = prefix.length === 0 ? name : `${prefix}/${name}`;
  const normalized = posix.normalize(combined);
  if (normalized.length === 0 || normalized === ".") return null;
  if (normalized === ".." || normalized.startsWith("../") || posix.isAbsolute(normalized)) {
    throw new Error("archive path escapes the stage");
  }
  return normalized;
}

function fieldText(header: Buffer, offset: number, length: number): string {
  let end = offset;
  const stop = offset + length;
  while (end < stop && header[end] !== 0) end += 1;
  return header.toString("utf8", offset, end);
}

function destinationFor(stage: string, relativePath: string): string {
  const root = resolve(stage);
  const full = resolve(root, relativePath);
  const rel = relative(root, full);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("archive path escapes the stage");
  return full;
}

function padding(size: number): number {
  const rest = size % BLOCK;
  return rest === 0 ? 0 : BLOCK - rest;
}

function isZero(header: Buffer): boolean {
  return header.every((byte) => byte === 0);
}

async function readBlock(handle: FileHandle): Promise<Buffer | null> {
  const buf = Buffer.alloc(BLOCK);
  let offset = 0;
  while (offset < BLOCK) {
    const { bytesRead } = await handle.read(buf, offset, BLOCK - offset, null);
    if (bytesRead === 0) {
      if (offset === 0) return null;
      throw new Error("the archive is truncated");
    }
    offset += bytesRead;
  }
  return buf;
}

async function readBytes(handle: FileHandle, size: number): Promise<Buffer> {
  const buf = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buf, offset, size - offset, null);
    if (bytesRead === 0) throw new Error("the archive is truncated");
    offset += bytesRead;
  }
  return buf;
}

async function discard(handle: FileHandle, size: number): Promise<void> {
  await discardExact(handle, size + padding(size));
}

async function discardExact(handle: FileHandle, size: number): Promise<void> {
  let left = size;
  const chunk = Buffer.alloc(Math.min(size, 64 * 1024));
  while (left > 0) {
    const want = Math.min(chunk.length, left);
    const { bytesRead } = await handle.read(chunk, 0, want, null);
    if (bytesRead === 0) throw new Error("the archive is truncated");
    left -= bytesRead;
  }
}

async function writeFull(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset);
    if (bytesWritten === 0) throw new Error("the archive write stalled");
    offset += bytesWritten;
  }
}
