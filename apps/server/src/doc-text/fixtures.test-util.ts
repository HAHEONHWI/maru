import { crc32, deflateRawSync, deflateSync } from "node:zlib";

const SECTOR = 512;
const MINI = 64;
const CUTOFF = 4096;
const END = 0xfffffffe;
const FREE = 0xffffffff;
const FAT_MARK = 0xfffffffd;
const NONE = 0xffffffff;

type Node = { name: string; type: 1 | 2 | 5; data?: Buffer; children: Node[]; start: number; size: number; id: number };

export function compoundFile(streams: Readonly<Record<string, Buffer>>): Buffer {
  const root: Node = { name: "Root Entry", type: 5, children: [], start: END, size: 0, id: 0 };
  for (const [path, data] of Object.entries(streams)) {
    const parts = path.split("/");
    let parent = root;
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      let child = parent.children.find((item) => item.name === part);
      if (child === undefined) {
        child = { name: part, type: last ? 2 : 1, children: [], start: END, size: 0, id: 0, ...(last ? { data } : {}) };
        parent.children.push(child);
      }
      parent = child;
    });
  }
  const nodes: Node[] = [];
  const visit = (node: Node) => {
    node.id = nodes.length;
    nodes.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  const streamNodes = nodes.filter((node) => node.type === 2);
  const miniParts: Buffer[] = [];
  const miniFat: number[] = [];
  for (const node of streamNodes) {
    const data = node.data ?? Buffer.alloc(0);
    node.size = data.length;
    if (data.length >= CUTOFF) continue;
    const count = Math.max(1, Math.ceil(data.length / MINI));
    node.start = miniFat.length;
    for (let index = 0; index < count; index += 1) miniFat.push(index === count - 1 ? END : miniFat.length + 1);
    const padded = Buffer.alloc(count * MINI);
    data.copy(padded);
    miniParts.push(padded);
  }
  const miniStream = Buffer.concat(miniParts);
  const sectors: Buffer[] = [];
  const fat: number[] = [];
  const place = (data: Buffer): number => {
    const count = Math.max(1, Math.ceil(data.length / SECTOR));
    const start = sectors.length;
    for (let index = 0; index < count; index += 1) {
      const block = Buffer.alloc(SECTOR);
      data.copy(block, 0, index * SECTOR, (index + 1) * SECTOR);
      sectors.push(block);
      fat.push(index === count - 1 ? END : start + index + 1);
    }
    return start;
  };
  for (const node of streamNodes) if (node.size >= CUTOFF) node.start = place(node.data ?? Buffer.alloc(0));
  root.size = miniStream.length;
  root.start = miniStream.length > 0 ? place(miniStream) : END;
  const miniFatBytes = Buffer.alloc(Math.max(1, Math.ceil((miniFat.length * 4) / SECTOR)) * SECTOR, 0xff);
  miniFat.forEach((value, index) => miniFatBytes.writeUInt32LE(value, index * 4));
  const miniFatStart = miniFat.length > 0 ? place(miniFatBytes) : END;
  const directory = Buffer.alloc(Math.ceil((nodes.length * 128) / SECTOR) * SECTOR);
  nodes.forEach((node, index) => {
    const offset = index * 128;
    const name = Buffer.from(`${node.name}\0`, "utf16le");
    name.copy(directory, offset);
    directory.writeUInt16LE(name.length, offset + 0x40);
    directory[offset + 0x42] = node.type;
    directory[offset + 0x43] = 1;
    directory.writeUInt32LE(NONE, offset + 0x44);
    directory.writeUInt32LE(NONE, offset + 0x48);
    directory.writeUInt32LE(node.children[0]?.id ?? NONE, offset + 0x4c);
    directory.writeUInt32LE(node.type === 1 ? 0 : node.start, offset + 0x74);
    directory.writeUInt32LE(node.type === 1 ? 0 : node.size, offset + 0x78);
  });
  for (let index = nodes.length; index * 128 < directory.length; index += 1) {
    directory.writeUInt32LE(NONE, index * 128 + 0x44);
    directory.writeUInt32LE(NONE, index * 128 + 0x48);
    directory.writeUInt32LE(NONE, index * 128 + 0x4c);
  }
  for (const node of nodes) {
    node.children.forEach((child, index) => {
      const next = node.children[index + 1];
      if (next !== undefined) directory.writeUInt32LE(next.id, child.id * 128 + 0x48);
    });
  }
  const directoryStart = place(directory);
  let fatCount = 1;
  while (fatCount * (SECTOR / 4) < sectors.length + fatCount) fatCount += 1;
  const fatStart = sectors.length;
  for (let index = 0; index < fatCount; index += 1) fat.push(FAT_MARK);
  const fatBytes = Buffer.alloc(fatCount * SECTOR, 0xff);
  fat.forEach((value, index) => fatBytes.writeUInt32LE(value, index * 4));
  for (let index = 0; index < fatCount; index += 1) sectors.push(fatBytes.subarray(index * SECTOR, (index + 1) * SECTOR));
  const header = Buffer.alloc(SECTOR, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x3e, 0x18);
  header.writeUInt16LE(3, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(9, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(fatCount, 0x2c);
  header.writeUInt32LE(directoryStart, 0x30);
  header.writeUInt32LE(CUTOFF, 0x38);
  header.writeUInt32LE(miniFatStart, 0x3c);
  header.writeUInt32LE(miniFat.length > 0 ? miniFatBytes.length / SECTOR : 0, 0x40);
  header.writeUInt32LE(END, 0x44);
  header.writeUInt32LE(0, 0x48);
  for (let index = 0; index < 109; index += 1) header.writeUInt32LE(index < fatCount ? fatStart + index : FREE, 0x4c + index * 4);
  return Buffer.concat([header, ...sectors]);
}

export function zipFile(entries: Readonly<Record<string, string | Buffer>>, stored: readonly string[] = []): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of Object.entries(entries)) {
    const data = typeof value === "string" ? Buffer.from(value, "utf8") : value;
    const method = stored.includes(name) ? 0 : 8;
    const body = method === 0 ? data : deflateRawSync(data);
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function record(tag: number, payload: Buffer): Buffer {
  if (payload.length < 0xfff) {
    const head = Buffer.alloc(4);
    head.writeUInt32LE((tag & 0x3ff) | (payload.length << 20), 0);
    return Buffer.concat([head, payload]);
  }
  const head = Buffer.alloc(8);
  head.writeUInt32LE((tag & 0x3ff) | (0xfff << 20), 0);
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

function wchars(...codes: number[]): Buffer {
  const out = Buffer.alloc(codes.length * 2);
  codes.forEach((code, index) => out.writeUInt16LE(code, index * 2));
  return out;
}

function control(code: number, id: string): Buffer {
  const name = Buffer.from(id.split("").reverse().join(""), "latin1");
  return Buffer.concat([wchars(code), name, Buffer.alloc(8), wchars(code)]);
}

function paragraph(...pieces: Buffer[]): Buffer {
  const text = Buffer.concat([...pieces, wchars(13)]);
  return Buffer.concat([record(66, Buffer.alloc(22)), record(67, text)]);
}

function utf16(text: string): Buffer {
  return Buffer.from(text, "utf16le");
}

export function hwpFileHeader(flags: number): Buffer {
  const header = Buffer.alloc(256);
  header.write("HWP Document File", 0, "latin1");
  header.writeUInt32LE(0x05010000, 32);
  header.writeUInt32LE(flags, 36);
  return header;
}

export function filler(seed: number, count: number): string {
  let state = seed;
  let out = "";
  for (let index = 0; index < count; index += 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    out += String.fromCharCode(0xac00 + (state % 11172));
    if (index % 9 === 8) out += " ";
  }
  return out;
}

export function sampleHwp(flags = 1): Buffer {
  const compress = (data: Buffer) => ((flags & 1) !== 0 ? deflateRawSync(data) : data);
  const section0 = Buffer.concat([
    paragraph(control(2, "secd"), control(2, "cold"), utf16("회의 안내")),
    paragraph(utf16("일시:"), control(9, "    "), utf16("12월 1일 오전 10시")),
    paragraph(utf16("장소: 3층 회의실"), wchars(10), utf16("준비물: 노트북")),
    paragraph(control(11, "tbl "), utf16("표 다음 문단")),
  ]);
  const section1 = Buffer.concat([
    paragraph(utf16("부록")),
    ...Array.from({ length: 12 }, (_value, index) => paragraph(utf16(filler(index + 1, 400)))),
    paragraph(utf16("끝.")),
  ]);
  return compoundFile({
    FileHeader: hwpFileHeader(flags),
    DocInfo: compress(Buffer.alloc(16)),
    "BodyText/Section0": compress(section0),
    "BodyText/Section1": compress(section1),
    PrvText: utf16("회의 안내 미리보기"),
  });
}

const HWPX_NS =
  'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"';

export function sampleHwpx(): Buffer {
  const section0 = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>',
    `<hs:sec ${HWPX_NS}>`,
    '<hp:p id="1"><hp:run charPrIDRef="0"><hp:secPr/><hp:t>회의 안내</hp:t></hp:run></hp:p>',
    '<hp:p id="2"><hp:run><hp:t>일시:<hp:tab/>12월 1일 &amp; 오전 10시</hp:t></hp:run></hp:p>',
    '<hp:p id="3"><hp:run><hp:t>장소: 3층</hp:t><hp:t> 회의실<hp:lineBreak/>준비물: 노트북</hp:t></hp:run></hp:p>',
    '<hp:p id="4"><hp:run><hp:tbl><hp:tr><hp:tc><hp:subList><hp:p><hp:run><hp:t>항목</hp:t></hp:run></hp:p></hp:subList></hp:tc>',
    "<hp:tc><hp:subList><hp:p><hp:run><hp:t>내용</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr></hp:tbl></hp:run></hp:p>",
    "</hs:sec>",
  ].join("");
  const section1 = `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${HWPX_NS}><hp:p><hp:run><hp:t><![CDATA[부록 <첨부>]]></hp:t></hp:run></hp:p></hs:sec>`;
  return zipFile(
    {
      mimetype: "application/hwp+zip",
      "version.xml": '<?xml version="1.0"?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version"/>',
      "Contents/content.hpf": '<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"/>',
      "Contents/section1.xml": section1,
      "Contents/section0.xml": section0,
    },
    ["mimetype"],
  );
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

export function sampleDocx(): Buffer {
  const document = [
    `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>`,
    '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Quarterly plan</w:t></w:r></w:p>',
    '<w:p><w:r><w:t xml:space="preserve">Owner:</w:t></w:r><w:r><w:tab/><w:t>Test Person</w:t></w:r></w:p>',
    "<w:p><w:r><w:t>First line</w:t><w:br/><w:t>Second line &lt;draft&gt;</w:t></w:r><w:r><w:delText>gone</w:delText></w:r></w:p>",
    "</w:body></w:document>",
  ].join("");
  return zipFile({ "[Content_Types].xml": "<Types/>", "word/document.xml": document });
}

const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

export function sampleXlsx(): Buffer {
  return zipFile({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook ${S} ${R}><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": `<sst ${S}><si><t>Item</t></si><si><t>Cost</t></si><si><r><t>Pa</t></r><r><t>per</t></r><rPh><t>x</t></rPh></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>12.5</v></c></row></sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Due Friday</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>`,
  });
}

function pdfObjects(objects: readonly string[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let length = parts[0]?.length ?? 0;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = Buffer.from(`${String(index + 1)} 0 obj\n${body}\nendobj\n`, "latin1");
    parts.push(chunk);
    length += chunk.length;
  });
  const xref = [`xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`, ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(length)}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

function flateStream(dict: string, data: Buffer): string {
  const packed = deflateSync(data);
  return `<< ${dict} /Length ${String(packed.length)} /Filter /FlateDecode >>\nstream\n${packed.toString("latin1")}\nendstream`;
}

export function samplePdf(): Buffer {
  const cmap = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    "2 beginbfchar <0001> <D68C> <0002> <C758> endbfchar",
    "1 beginbfrange <0003> <0004> [<C548> <B0B4>] endbfrange",
    "endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");
  const content = [
    "BT /F1 12 Tf 72 720 Td (Meeting notice \\(draft\\)) Tj ET",
    "BT /F1 12 Tf 72 700 Td [(Room) -300 (3)] TJ ET",
    "BT /F2 12 Tf 1 0 0 1 72 680 Tm <00010002> Tj <00030004> Tj ET",
  ].join("\n");
  return pdfObjects([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>",
    flateStream("", Buffer.from(content, "latin1")),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /ToUnicode 7 0 R >>",
    flateStream("", Buffer.from(cmap, "latin1")),
  ]);
}
