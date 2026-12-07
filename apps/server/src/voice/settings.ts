import type { DatabaseSync } from "node:sqlite";
import { parse, url, type Params, type VoiceApiState } from "@chaeyn/maru-protocol";
import { lockedError, rethrowSeal } from "../accounts/accounts.js";
import { text, textOrNull } from "../db/rows.js";
import { MethodError } from "../protocol/errors.js";
import type { SecretStore } from "../secrets/store.js";
import type { VoiceEngines } from "./registry.js";

export const SONIOX_SECRET = "voice:soniox";

const GPU_SERVER_KEY = "voice.gpuServer";
const API_SETTINGS_KEY = "voice.api";

interface ApiMeta {
  readonly enabled: boolean;
  readonly last4: string | null;
}

const EMPTY_META: ApiMeta = { enabled: false, last4: null };

function lastFour(key: string): string | null {
  return key.length >= 12 ? key.slice(-4) : null;
}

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

function readApiMeta(db: DatabaseSync): ApiMeta {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(API_SETTINGS_KEY);
  const raw = row === undefined ? null : textOrNull(row, "value");
  if (raw === null) return EMPTY_META;
  try {
    const parsed = JSON.parse(raw) as Partial<ApiMeta>;
    return {
      enabled: parsed.enabled === true,
      last4: typeof parsed.last4 === "string" && parsed.last4.length > 0 ? parsed.last4 : null,
    };
  } catch {
    return EMPTY_META;
  }
}

function writeApiMeta(db: DatabaseSync, meta: ApiMeta | null): void {
  if (meta === null) {
    db.prepare("DELETE FROM settings WHERE key = ?").run(API_SETTINGS_KEY);
    return;
  }
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(
    API_SETTINGS_KEY,
    JSON.stringify(meta),
  );
}

export function readVoiceApiEnabled(db: DatabaseSync): boolean {
  return readApiMeta(db).enabled;
}

export async function readSonioxKey(secrets: SecretStore): Promise<string | null> {
  if (secrets.locked()) return null;
  try {
    const key = await secrets.get(SONIOX_SECRET);
    return key === null || key.length === 0 ? null : key;
  } catch {
    return null;
  }
}

export async function readVoiceApiState(db: DatabaseSync, secrets: SecretStore): Promise<VoiceApiState> {
  const meta = readApiMeta(db);
  if (secrets.locked()) {
    return {
      configured: meta.last4 !== null,
      enabled: false,
      ...(meta.last4 === null ? {} : { last4: meta.last4 }),
    };
  }
  const key = await readSonioxKey(secrets);
  if (key === null) return { configured: false, enabled: false };
  const last4 = lastFour(key);
  return {
    configured: true,
    enabled: meta.enabled,
    ...(last4 === null ? {} : { last4 }),
  };
}

export async function writeVoiceApi(
  db: DatabaseSync,
  secrets: SecretStore,
  params: Params<"voice.api.set">,
): Promise<void> {
  const current = readApiMeta(db);
  if (params.apiKey !== undefined) {
    if (secrets.locked()) throw lockedError(secrets);
    if (params.apiKey === null) {
      if (params.enabled === true) {
        throw new MethodError("invalid_params", "save a Soniox API key before enabling it");
      }
      try {
        await secrets.delete(SONIOX_SECRET);
      } catch (error) {
        rethrowSeal(error);
      }
      writeApiMeta(db, null);
      return;
    }
    const trimmed = params.apiKey.trim();
    if (trimmed.length === 0) throw new MethodError("invalid_params", "API key cannot be empty");
    try {
      await secrets.put(SONIOX_SECRET, trimmed);
    } catch (error) {
      rethrowSeal(error);
    }
    writeApiMeta(db, {
      enabled: params.enabled ?? current.enabled,
      last4: lastFour(trimmed),
    });
    return;
  }
  if (params.enabled !== undefined) {
    if (params.enabled) {
      if (secrets.locked()) throw lockedError(secrets);
      const key = await readSonioxKey(secrets);
      if (key === null) throw new MethodError("invalid_params", "save a Soniox API key before enabling it");
      writeApiMeta(db, { enabled: true, last4: lastFour(key) });
      return;
    }
    writeApiMeta(db, { enabled: false, last4: current.last4 });
  }
}

export function chosenEngines(engines: VoiceEngines, gpuServer: string | null, apiEnabled = false): ReadonlySet<string> {
  const allowed = new Set<string>();
  for (const engine of [...engines.stt, ...engines.tts]) {
    if (engine.backend === "gpu-server" && gpuServer !== null) allowed.add(engine.id);
    if (engine.backend === "api" && apiEnabled) allowed.add(engine.id);
  }
  return allowed;
}
