#!/usr/bin/env node
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { median } from "./bench-desktop.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      !context.parentURL ||
      !specifier.startsWith(".") ||
      !specifier.endsWith(".js")
    )
      return nextResolve(specifier, context);
    const candidate = path.resolve(
      path.dirname(fileURLToPath(context.parentURL)),
      `${specifier.slice(0, -3)}.ts`,
    );
    if (!existsSync(candidate)) return nextResolve(specifier, context);
    return nextResolve(pathToFileURL(candidate).href, context);
  },
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docTextDir = path.join(root, "apps", "server", "src", "doc-text");
const workerFile = path.join(
  root,
  "apps",
  "desktop",
  "out",
  "main",
  "docTextWorker.js",
);

const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const R =
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = { runs: 5, json: null };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === "--runs") {
      const runs = Number(argv[++at]);
      if (!Number.isInteger(runs) || runs < 1)
        throw new Error("--runs needs a positive whole number");
      options.runs = runs;
    } else if (arg === "--json") options.json = argv[++at] ?? null;
    else throw new Error(`unknown option ${arg}`);
  }
  return options;
}

/** @param {(entries: Record<string, string>) => Buffer} zipFile @param {number} paragraphs */
export function largeDocx(zipFile, paragraphs) {
  const parts = [
    `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>`,
  ];
  for (let index = 0; index < paragraphs; index += 1)
    parts.push(
      `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Section ${index}: </w:t></w:r><w:r><w:t>The plan for item ${index} covers scope, owners, dates &amp; risks in one paragraph.</w:t></w:r></w:p>`,
    );
  parts.push("</w:body></w:document>");
  return zipFile({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": parts.join(""),
  });
}

/** @param {(entries: Record<string, string>) => Buffer} zipFile @param {number} rows */
export function largeXlsx(zipFile, rows) {
  const column = "ABCDEFGH";
  const strings = Array.from(
    { length: 2000 },
    (_value, index) => `<si><t>Label ${index}</t></si>`,
  );
  const parts = [`<worksheet ${S}><sheetData>`];
  for (let row = 1; row <= rows; row += 1) {
    parts.push(`<row r="${row}">`);
    for (let at = 0; at < column.length; at += 1)
      parts.push(
        at % 2 === 0
          ? `<c r="${column[at]}${row}" t="s"><v>${(row * 7 + at) % 2000}</v></c>`
          : `<c r="${column[at]}${row}"><v>${row * 1.5 + at}</v></c>`,
      );
    parts.push("</row>");
  }
  parts.push("</sheetData></worksheet>");
  return zipFile({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook ${S} ${R}><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/sharedStrings.xml": `<sst ${S}>${strings.join("")}</sst>`,
    "xl/worksheets/sheet1.xml": parts.join(""),
  });
}

async function stallDuring(work) {
  let last = performance.now();
  let stall = 0;
  const tick = () => {
    const now = performance.now();
    stall = Math.max(stall, now - last);
    last = now;
  };
  const timer = setInterval(tick, 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  stall = 0;
  const start = performance.now();
  const result = await work();
  const total = performance.now() - start;
  tick();
  clearInterval(timer);
  return { total, stall, result };
}

function inThread(documentText, bytes) {
  return stallDuring(
    () =>
      new Promise((resolve) =>
        setImmediate(() => resolve(documentText(bytes).text.length)),
      ),
  );
}

function inWorker(bytes) {
  return stallDuring(
    () =>
      new Promise((resolve, reject) => {
        const copy = new Uint8Array(bytes);
        const worker = new Worker(workerFile);
        worker.once("message", (message) => {
          void worker.terminate();
          if (message.ok) resolve(message.text.length);
          else reject(new Error(message.reason ?? "the worker failed"));
        });
        worker.once("error", reject);
        worker.postMessage(copy, [copy.buffer]);
      }),
  );
}

const fixed = (value) => value.toFixed(1);

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const [{ documentText }, { zipFile }] = await Promise.all([
    import(pathToFileURL(path.join(docTextDir, "index.ts")).href),
    import(pathToFileURL(path.join(docTextDir, "fixtures.test-util.ts")).href),
  ]);
  const files = [
    ["DOCX, 20k paragraphs", largeDocx(zipFile, 20_000)],
    ["DOCX, 200k paragraphs", largeDocx(zipFile, 200_000)],
    ["XLSX, 20k rows x 8", largeXlsx(zipFile, 20_000)],
    ["XLSX, 200k rows x 8", largeXlsx(zipFile, 200_000)],
  ];
  const hasWorker = existsSync(workerFile);
  if (!hasWorker)
    console.log(
      `no ${path.relative(root, workerFile)}: build apps/desktop to measure the worker`,
    );
  const rows = [];
  for (const [label, bytes] of files) {
    const modes = [["in the calling thread", () => inThread(documentText, bytes)]];
    if (hasWorker) modes.push(["in the worker", () => inWorker(bytes)]);
    for (const [mode, run] of modes) {
      const samples = [];
      for (let at = 0; at < options.runs; at += 1) samples.push(await run());
      rows.push({
        file: label,
        fileMb: Number((bytes.length / 1024 / 1024).toFixed(2)),
        mode,
        chars: samples[0].result,
        totalMs: Number(fixed(median(samples.map((sample) => sample.total)))),
        stallMs: Number(fixed(median(samples.map((sample) => sample.stall)))),
      });
    }
  }
  console.log(
    `Office text extraction (median of ${options.runs}; lower is better)\n`,
  );
  console.log(
    `  ${"file".padEnd(24)} ${"size".padEnd(9)} ${"where".padEnd(22)} ${"total".padEnd(10)} longest stall of the calling thread`,
  );
  for (const row of rows)
    console.log(
      `  ${row.file.padEnd(24)} ${`${row.fileMb} MB`.padEnd(9)} ${row.mode.padEnd(22)} ${`${row.totalMs} ms`.padEnd(10)} ${row.stallMs} ms`,
    );
  if (options.json) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(options.json, `${JSON.stringify(rows, null, 2)}\n`);
    console.log(`\nwrote ${options.json}`);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
