import { inflateRawSync, inflateSync } from "node:zlib";
import { CompoundFile } from "./cfb.js";
import { DocTextError } from "./errors.js";

const PARA_TEXT = 67;
const INFLATE_LIMIT = 256 * 1024 * 1024;
const INLINE = new Set([4, 5, 6, 7, 8, 9, 19, 20]);
const EXTENDED = new Set([1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23]);

export function isHwp(file: CompoundFile): boolean {
  if (!file.has("FileHeader")) return false;
  return file.read("FileHeader").subarray(0, 17).toString("latin1") === "HWP Document File";
}

export function hwpText(file: CompoundFile): string {
  const header = file.read("FileHeader");
  if (header.length < 40) throw new DocTextError("the HWP file header is cut short");
  const flags = header.readUInt32LE(36);
  const compressed = (flags & 1) !== 0;
  if ((flags & 2) !== 0) throw new DocTextError("the HWP file is protected by a password");
  const sections = sectionNames(file, "BodyText");
  if ((flags & 4) !== 0 || sections.length === 0) {
    const preview = previewText(file);
    if (preview.length > 0) return preview;
    throw new DocTextError("the HWP file is a distribution document, and its body cannot be read");
  }
  const parts = sections.map((name) => sectionText(file.read(name), compressed));
  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function sectionNames(file: CompoundFile, storage: string): string[] {
  return file
    .names()
    .map((name) => ({ name, match: new RegExp(`^${storage}/Section(\\d+)$`).exec(name) }))
    .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null && file.has(item.name))
    .sort((left, right) => Number(left.match[1]) - Number(right.match[1]))
    .map((item) => item.name);
}

function previewText(file: CompoundFile): string {
  if (!file.has("PrvText")) return "";
  return file.read("PrvText").toString("utf16le").replace(/\0/g, "").replace(/\r\n?/g, "\n").trim();
}

function inflate(data: Buffer): Buffer {
  try {
    return inflateRawSync(data, { maxOutputLength: INFLATE_LIMIT });
  } catch {
    try {
      return inflateSync(data, { maxOutputLength: INFLATE_LIMIT });
    } catch {
      throw new DocTextError("an HWP section could not be decompressed");
    }
  }
}

function sectionText(raw: Buffer, compressed: boolean): string {
  const data = compressed ? inflate(raw) : raw;
  const lines: string[] = [];
  let offset = 0;
  while (offset + 4 <= data.length) {
    const head = data.readUInt32LE(offset);
    offset += 4;
    const tag = head & 0x3ff;
    let size = (head >>> 20) & 0xfff;
    if (size === 0xfff) {
      if (offset + 4 > data.length) break;
      size = data.readUInt32LE(offset);
      offset += 4;
    }
    if (offset + size > data.length) break;
    if (tag === PARA_TEXT) lines.push(paraText(data.subarray(offset, offset + size)));
    offset += size;
  }
  return lines.join("\n");
}

function paraText(data: Buffer): string {
  let out = "";
  let index = 0;
  const count = Math.floor(data.length / 2);
  while (index < count) {
    const code = data.readUInt16LE(index * 2);
    if (code >= 32) {
      out += String.fromCharCode(code);
      index += 1;
      continue;
    }
    if (INLINE.has(code) || EXTENDED.has(code)) {
      if (code === 9) out += "\t";
      index += 8;
      continue;
    }
    if (code === 10) out += "\n";
    else if (code === 24) out += "-";
    else if (code === 30 || code === 31) out += " ";
    index += 1;
  }
  return out.replace(/[ \t]+$/gm, "");
}
