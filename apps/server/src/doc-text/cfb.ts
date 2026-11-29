import { DocTextError } from "./errors.js";

const SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const NO_STREAM = 0xffffffff;
const ENTRY_BYTES = 128;
const MAX_ENTRIES = 100_000;

type Entry = {
  readonly name: string;
  readonly type: number;
  readonly left: number;
  readonly right: number;
  readonly child: number;
  readonly start: number;
  readonly size: number;
};

export function isCompoundFile(bytes: Uint8Array): boolean {
  return bytes.length >= 512 && Buffer.from(bytes.subarray(0, 8)).equals(SIGNATURE);
}

export class CompoundFile {
  private readonly bytes: Buffer;
  private readonly sectorSize: number;
  private readonly miniSectorSize: number;
  private readonly miniCutoff: number;
  private readonly fat: number[];
  private readonly miniFat: number[];
  private readonly entries: Entry[];
  private readonly miniStream: Buffer;
  private readonly paths = new Map<string, Entry>();

  constructor(input: Uint8Array) {
    if (!isCompoundFile(input)) throw new DocTextError("the file is not an OLE compound file");
    this.bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const sectorShift = this.bytes.readUInt16LE(0x1e);
    const miniShift = this.bytes.readUInt16LE(0x20);
    if (sectorShift !== 9 && sectorShift !== 12) throw new DocTextError("the compound file has an unknown sector size");
    this.sectorSize = 1 << sectorShift;
    this.miniSectorSize = 1 << miniShift;
    this.miniCutoff = this.bytes.readUInt32LE(0x38);
    this.fat = this.readFat();
    this.entries = this.readEntries(this.bytes.readUInt32LE(0x30));
    const root = this.entries[0];
    if (root === undefined) throw new DocTextError("the compound file has no root entry");
    this.miniStream = root.start === END_OF_CHAIN ? Buffer.alloc(0) : this.chain(root.start, root.size);
    this.miniFat = this.readMiniFat(this.bytes.readUInt32LE(0x3c), this.bytes.readUInt32LE(0x40));
    this.index(root.child, "", new Set());
  }

  names(): string[] {
    return [...this.paths.keys()];
  }

  has(path: string): boolean {
    return this.paths.get(path)?.type === 2;
  }

  read(path: string): Buffer {
    const entry = this.paths.get(path);
    if (entry === undefined || entry.type !== 2) throw new DocTextError(`the compound file has no stream ${path}`);
    if (entry.size < this.miniCutoff) return this.miniChain(entry.start, entry.size);
    return this.chain(entry.start, entry.size);
  }

  private sector(index: number): Buffer {
    const start = (index + 1) * this.sectorSize;
    if (start + this.sectorSize > this.bytes.length) throw new DocTextError("the compound file is cut short");
    return this.bytes.subarray(start, start + this.sectorSize);
  }

  private readFat(): number[] {
    const count = this.bytes.readUInt32LE(0x2c);
    const sectors: number[] = [];
    for (let index = 0; index < 109 && sectors.length < count; index += 1) {
      sectors.push(this.bytes.readUInt32LE(0x4c + index * 4));
    }
    let difat = this.bytes.readUInt32LE(0x44);
    const seen = new Set<number>();
    const perSector = this.sectorSize / 4 - 1;
    while (sectors.length < count && difat !== END_OF_CHAIN && difat !== FREE) {
      if (seen.has(difat)) throw new DocTextError("the compound file has a loop in its sector table");
      seen.add(difat);
      const block = this.sector(difat);
      for (let index = 0; index < perSector && sectors.length < count; index += 1) sectors.push(block.readUInt32LE(index * 4));
      difat = block.readUInt32LE(perSector * 4);
    }
    const fat: number[] = [];
    for (const index of sectors) {
      const block = this.sector(index);
      for (let offset = 0; offset < block.length; offset += 4) fat.push(block.readUInt32LE(offset));
    }
    return fat;
  }

  private chainSectors(start: number, table: readonly number[]): number[] {
    const list: number[] = [];
    const seen = new Set<number>();
    let current = start;
    while (current !== END_OF_CHAIN && current !== FREE) {
      if (seen.has(current) || current >= table.length) throw new DocTextError("the compound file has a broken sector chain");
      seen.add(current);
      list.push(current);
      current = table[current] ?? END_OF_CHAIN;
    }
    return list;
  }

  private chain(start: number, size?: number): Buffer {
    const data = Buffer.concat(this.chainSectors(start, this.fat).map((index) => this.sector(index)));
    return size === undefined ? data : data.subarray(0, Math.min(size, data.length));
  }

  private miniChain(start: number, size: number): Buffer {
    const parts = this.chainSectors(start, this.miniFat).map((index) => {
      const offset = index * this.miniSectorSize;
      return this.miniStream.subarray(offset, offset + this.miniSectorSize);
    });
    return Buffer.concat(parts).subarray(0, size);
  }

  private readMiniFat(start: number, count: number): number[] {
    if (count === 0 || start === END_OF_CHAIN) return [];
    const data = this.chain(start);
    const table: number[] = [];
    for (let offset = 0; offset + 4 <= data.length; offset += 4) table.push(data.readUInt32LE(offset));
    return table;
  }

  private readEntries(start: number): Entry[] {
    const data = this.chain(start);
    const entries: Entry[] = [];
    for (let offset = 0; offset + ENTRY_BYTES <= data.length && entries.length < MAX_ENTRIES; offset += ENTRY_BYTES) {
      const nameBytes = Math.min(data.readUInt16LE(offset + 0x40), 64);
      const name = data.subarray(offset, offset + Math.max(0, nameBytes - 2)).toString("utf16le");
      entries.push({
        name,
        type: data[offset + 0x42] ?? 0,
        left: data.readUInt32LE(offset + 0x44),
        right: data.readUInt32LE(offset + 0x48),
        child: data.readUInt32LE(offset + 0x4c),
        start: data.readUInt32LE(offset + 0x74),
        size: data.readUInt32LE(offset + 0x78),
      });
    }
    return entries;
  }

  private index(id: number, prefix: string, seen: Set<number>): void {
    if (id === NO_STREAM || seen.has(id)) return;
    const entry = this.entries[id];
    if (entry === undefined) return;
    seen.add(id);
    this.index(entry.left, prefix, seen);
    const path = `${prefix}${entry.name}`;
    if (entry.type === 1 || entry.type === 2) this.paths.set(path, entry);
    if (entry.type === 1) this.index(entry.child, `${path}/`, seen);
    this.index(entry.right, prefix, seen);
  }
}
