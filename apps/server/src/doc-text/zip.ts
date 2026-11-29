import { inflateRawSync } from "node:zlib";
import { DocTextError } from "./errors.js";

const END_RECORD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const ENTRY_LIMIT = 256 * 1024 * 1024;

type ZipEntry = {
  readonly name: string;
  readonly method: number;
  readonly compressed: number;
  readonly size: number;
  readonly offset: number;
};

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 22 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export class ZipArchive {
  private readonly bytes: Buffer;
  private readonly entries = new Map<string, ZipEntry>();

  constructor(input: Uint8Array) {
    this.bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const end = this.findEnd();
    const count = this.bytes.readUInt16LE(end + 10);
    let offset = this.bytes.readUInt32LE(end + 16);
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > this.bytes.length || this.bytes.readUInt32LE(offset) !== CENTRAL) {
        throw new DocTextError("the zip directory is damaged");
      }
      const nameLength = this.bytes.readUInt16LE(offset + 28);
      const extraLength = this.bytes.readUInt16LE(offset + 30);
      const commentLength = this.bytes.readUInt16LE(offset + 32);
      const name = this.bytes.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
      this.entries.set(name, {
        name,
        method: this.bytes.readUInt16LE(offset + 10),
        compressed: this.bytes.readUInt32LE(offset + 20),
        size: this.bytes.readUInt32LE(offset + 24),
        offset: this.bytes.readUInt32LE(offset + 42),
      });
      offset += 46 + nameLength + extraLength + commentLength;
    }
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  text(name: string): string {
    return this.read(name).toString("utf8");
  }

  read(name: string): Buffer {
    const entry = this.entries.get(name);
    if (entry === undefined) throw new DocTextError(`the zip has no ${name}`);
    const local = entry.offset;
    if (local + 30 > this.bytes.length || this.bytes.readUInt32LE(local) !== LOCAL) throw new DocTextError("the zip entry is damaged");
    const start = local + 30 + this.bytes.readUInt16LE(local + 26) + this.bytes.readUInt16LE(local + 28);
    const data = this.bytes.subarray(start, start + entry.compressed);
    if (entry.method === 0) return data;
    if (entry.method !== 8) throw new DocTextError(`the zip entry ${name} uses an unknown compression`);
    if (entry.size > ENTRY_LIMIT) throw new DocTextError(`the zip entry ${name} is too large`);
    try {
      return inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) });
    } catch {
      throw new DocTextError(`the zip entry ${name} could not be decompressed`);
    }
  }

  private findEnd(): number {
    const floor = Math.max(0, this.bytes.length - 22 - 0xffff);
    for (let offset = this.bytes.length - 22; offset >= floor; offset -= 1) {
      if (this.bytes.readUInt32LE(offset) === END_RECORD) return offset;
    }
    throw new DocTextError("the file is not a readable zip");
  }
}
