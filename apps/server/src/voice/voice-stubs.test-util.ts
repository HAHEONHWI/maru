import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SUPERTONIC_FILES = [
  "duration_predictor.int8.onnx",
  "text_encoder.int8.onnx",
  "vector_estimator.onnx",
  "vocoder.int8.onnx",
  "tts.json",
  "unicode_indexer.bin",
  "voice.bin",
];

const SHERPA_STUB = `
const { appendFileSync, writeFileSync } = require("node:fs");
const { join, dirname } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "calls"), JSON.stringify(args) + "\\n");
const output = args.find((arg) => arg.startsWith("--output-filename=")).slice("--output-filename=".length);
appendFileSync(join(__dirname, "outputs"), output + "\\n");
const sentence = args.at(-1);
if (sentence.includes("crash")) { process.stderr.write("bad input\\nmodel failed\\n"); writeFileSync(output, "partial"); process.exit(3); }
process.stdout.write("sample=1, progress=1.0\\n");
const data = Buffer.alloc(sentence.length * 2, 1);
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(44100, 24); header.writeUInt32LE(88200, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write("data", 36); header.writeUInt32LE(data.length, 40);
writeFileSync(output, Buffer.concat([header, data]));
`;

export function writeSupertonicModel(folder: string): void {
  mkdirSync(folder, { recursive: true });
  for (const file of SUPERTONIC_FILES) writeFileSync(join(folder, file), "model");
}

export function writeSherpaStub(bin: string): string {
  const cli = join(bin, "sherpa-onnx-offline-tts");
  writeFileSync(cli, `#!${process.execPath}\n${SHERPA_STUB}`);
  chmodSync(cli, 0o755);
  return cli;
}

const NANO_STUB = `
import { appendFileSync } from "node:fs";
const [model, runtime] = process.argv.slice(2);
appendFileSync(new URL("./started", import.meta.url), JSON.stringify({ pid: process.pid, model, runtime }) + "\\n");
process.on("message", (request) => {
  const bytes = request.audio.byteLength;
  if (bytes === 6) return process.send({ id: request.id, error: "bad audio" });
  if (bytes === 8) return process.exit(9);
  if (bytes === 10) return setInterval(() => undefined, 1000);
  process.send({ id: request.id, text: " Heard " + bytes + " bytes" + (request.language ? " in " + request.language : "") + ". " });
});
process.on("disconnect", () => process.exit(0));
`;

export function writeNanoStub(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const script = join(folder, "nano-stub.mjs");
  writeFileSync(script, NANO_STUB);
  return script;
}
