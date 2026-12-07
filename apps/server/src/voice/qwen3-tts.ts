import type { FetchLike } from "../providers/types.js";
import { setting } from "./program.js";
import type { EngineCheck, TtsEngine } from "./registry.js";
import { sentenceLanguage } from "./supertonic.js";
import { readWav } from "./wav.js";

export const QWEN_TTS_VOICE_ENV = "MARU_VOICE_QWEN_TTS_VOICE";
export const QWEN_TTS_MODEL_ENV = "MARU_VOICE_QWEN_TTS_MODEL";

const CHECK_TIMEOUT_MS = 3_000;
const TTS_TIMEOUT_MS = 60_000;
const DEFAULT_VOICE = "vivian";
const DEFAULT_PCM_RATE = 24_000;

const TTS_MODEL_HINT = /tts|speech|omni/i;
const ASR_ONLY_HINT = /asr|whisper|transcri/i;

export interface Qwen3TtsOptions {
  readonly address: () => string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: FetchLike;
  readonly checkTimeoutMs?: number;
  readonly timeoutMs?: number;
}

export function qwenTtsLanguage(sentence: string): "Korean" | "Japanese" | "English" {
  const lang = sentenceLanguage(sentence);
  if (lang === "ko") return "Korean";
  if (lang === "ja") return "Japanese";
  return "English";
}

export function qwen3Tts(options: Qwen3TtsOptions): TtsEngine {
  const env = options.env ?? {};
  const fetchFn = options.fetch ?? globalThis.fetch;
  const checkTimeoutMs = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const timeoutMs = options.timeoutMs ?? TTS_TIMEOUT_MS;

  const base = (): string => {
    const address = options.address();
    if (address === null) throw new Error("no GPU server address");
    return address.replace(/\/+$/, "");
  };

  const resolveModel = async (signal: AbortSignal): Promise<{ readonly ok: true; readonly model: string } | { readonly ok: false; readonly reason: "unreachable" | "no_model" }> => {
    let response: Response;
    try {
      response = await fetchFn(`${base()}/v1/models`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(checkTimeoutMs)]),
      });
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const configured = setting(env, QWEN_TTS_MODEL_ENV);
    if (configured !== undefined) return { ok: true, model: configured };
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    const ids = modelIds(body);
    const chosen = ids.find((id) => TTS_MODEL_HINT.test(id)) ?? ids.find((id) => !ASR_ONLY_HINT.test(id));
    if (chosen === undefined) return { ok: false, reason: "no_model" };
    return { ok: true, model: chosen };
  };

  return {
    id: "qwen3-tts",
    backend: "gpu-server",
    remote: true,
    async check(): Promise<EngineCheck> {
      const resolved = await resolveModel(new AbortController().signal);
      return resolved.ok ? { ready: true } : { ready: false, reason: resolved.reason };
    },
    async *stream(text, { signal }) {
      const resolved = await resolveModel(signal);
      if (!resolved.ok) {
        throw new Error(resolved.reason === "no_model" ? "the GPU server serves no text-to-speech model" : "the GPU server is unreachable");
      }
      const voice = setting(env, QWEN_TTS_VOICE_ENV) ?? DEFAULT_VOICE;
      for await (const sentence of text) {
        const response = await fetchFn(`${base()}/v1/audio/speech`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: resolved.model,
            input: sentence,
            voice,
            language: qwenTtsLanguage(sentence),
            response_format: "wav",
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        });
        if (!response.ok) throw new Error(`the GPU server answered ${String(response.status)}`);
        const file = Buffer.from(await response.arrayBuffer());
        if (file.length < 2) throw new Error("the GPU server sent no speech audio");
        if (file.length >= 12 && file.toString("ascii", 0, 4) === "RIFF" && file.toString("ascii", 8, 12) === "WAVE") {
          yield readWav(file);
        } else {
          const even = file.length - (file.length % 2);
          yield {
            audio: new Uint8Array(file.buffer, file.byteOffset, even),
            rate: DEFAULT_PCM_RATE,
          };
        }
      }
    },
  };
}

function modelIds(body: unknown): string[] {
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) return [];
  const ids: string[] = [];
  for (const item of body.data as unknown[]) {
    if (typeof item === "object" && item !== null && "id" in item && typeof item.id === "string" && item.id.length > 0) {
      ids.push(item.id);
    }
  }
  return ids;
}
