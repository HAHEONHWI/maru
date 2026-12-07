import type { DatabaseSync } from "node:sqlite";
import { parse, url } from "@chaeyn/maru-protocol";
import { text } from "../db/rows.js";
import type { VoiceEngines } from "./registry.js";

const GPU_SERVER_KEY = "voice.gpuServer";

export function readGpuServer(db: DatabaseSync): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(GPU_SERVER_KEY);
  if (row === undefined) return null;
  const parsed = parse(url, JSON.parse(text(row, "value")) as unknown);
  return parsed.ok ? parsed.value : null;
}

export function writeGpuServer(db: DatabaseSync, address: string | null): void {
  if (address === null) {
    db.prepare("DELETE FROM settings WHERE key = ?").run(GPU_SERVER_KEY);
    return;
  }
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(
    GPU_SERVER_KEY,
    JSON.stringify(address),
  );
}

export function chosenEngines(engines: VoiceEngines, gpuServer: string | null): ReadonlySet<string> {
  if (gpuServer === null) return new Set();
  return new Set([...engines.stt, ...engines.tts].flatMap((engine) => (engine.backend === "gpu-server" ? [engine.id] : [])));
}
