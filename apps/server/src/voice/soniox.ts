import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import { WebSocket, type RawData } from "ws";
import type { FetchLike } from "../providers/types.js";
import { setting } from "./program.js";
import type { SttChunk, SttEngine, TtsEngine } from "./registry.js";
import { sentenceLanguage } from "./supertonic.js";
import { readWav } from "./wav.js";

export const SONIOX_STT_URL_ENV = "MARU_VOICE_SONIOX_STT_URL";
export const SONIOX_TTS_URL_ENV = "MARU_VOICE_SONIOX_TTS_URL";
export const SONIOX_STT_MODEL_ENV = "MARU_VOICE_SONIOX_STT_MODEL";
export const SONIOX_TTS_MODEL_ENV = "MARU_VOICE_SONIOX_TTS_MODEL";
export const SONIOX_TTS_VOICE_ENV = "MARU_VOICE_SONIOX_TTS_VOICE";

const DEFAULT_STT_URL = "wss://stt-rt.soniox.com/transcribe-websocket";
const DEFAULT_TTS_URL = "https://tts-rt.soniox.com/tts";
const DEFAULT_STT_MODEL = "stt-rt-preview";
const DEFAULT_TTS_MODEL = "tts-rt-v2";
const DEFAULT_TTS_VOICE = "Bryce";
const DEFAULT_TTS_RATE = 24_000;
const BASE_STT_TIMEOUT_MS = 60_000;
const TTS_TIMEOUT_MS = 60_000;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;

export interface SonioxOptions {
  readonly apiKey: () => Promise<string | null>;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetch?: FetchLike;
  readonly sttUrl?: string;
  readonly ttsUrl?: string;
  readonly baseTimeoutMs?: number;
  readonly ttsTimeoutMs?: number;
}

interface SonioxToken {
  readonly text?: unknown;
  readonly is_final?: unknown;
}

interface SonioxMessage {
  readonly tokens?: unknown;
  readonly finished?: unknown;
  readonly error_code?: unknown;
  readonly error_message?: unknown;
}

function sanitize(message: string, key: string): string {
  return key.length === 0 ? message : message.split(key).join("••••");
}

function rawToText(data: RawData): string {
  if (typeof data === "string") return data;
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data).toString("utf8");
}

function extractTokens(tokens: unknown): { readonly finalText: string; readonly partialText: string } {
  if (!Array.isArray(tokens)) return { finalText: "", partialText: "" };
  let finalText = "";
  let partialText = "";
  for (const raw of tokens) {
    if (typeof raw !== "object" || raw === null) continue;
    const token = raw as SonioxToken;
    if (typeof token.text !== "string") continue;
    if (token.is_final === true) finalText += token.text;
    else partialText += token.text;
  }
  return { finalText, partialText };
}

export function sonioxStt(options: SonioxOptions): SttEngine {
  const env = options.env ?? {};
  const baseTimeoutMs = options.baseTimeoutMs ?? BASE_STT_TIMEOUT_MS;
  const endpoint = (): string => options.sttUrl ?? setting(env, SONIOX_STT_URL_ENV) ?? DEFAULT_STT_URL;
  const model = (): string => setting(env, SONIOX_STT_MODEL_ENV) ?? DEFAULT_STT_MODEL;

  return {
    id: "soniox",
    backend: "api",
    remote: true,
    async check() {
      const key = await options.apiKey();
      return key === null || key.length === 0 ? { ready: false, reason: "not_chosen" } : { ready: true };
    },
    async *stream(audio, { language, signal }) {
      const key = await options.apiKey();
      if (key === null || key.length === 0) throw new Error("no Soniox API key");

      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of audio) {
        chunks.push(chunk);
        bytes += chunk.byteLength;
      }

      const timeoutMs = baseTimeoutMs + Math.ceil((bytes / BYTES_PER_SECOND) * 1000);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      if (deadline.aborted) throw new Error(signal.aborted ? "cancelled" : "Soniox timed out");

      const queue: SttChunk[] = [];
      const state: { ended: boolean; failure: Error | null; wake: (() => void) | null } = {
        ended: false,
        failure: null,
        wake: null,
      };

      const notify = (): void => {
        const next = state.wake;
        state.wake = null;
        next?.();
      };

      const fail = (error: unknown): void => {
        if (state.failure !== null || state.ended) return;
        const raw = error instanceof Error ? error.message : String(error);
        state.failure = new Error(sanitize(raw, key));
        state.ended = true;
        notify();
      };

      const socket = new WebSocket(endpoint(), {
        headers: { Authorization: `Bearer ${key}` },
      });

      const onAbort = (): void => {
        socket.terminate();
        fail(new Error(signal.aborted ? "cancelled" : "Soniox timed out"));
      };
      deadline.addEventListener("abort", onAbort, { once: true });

      socket.on("open", () => {
        const config: Record<string, unknown> = {
          api_key: key,
          model: model(),
          audio_format: "pcm_s16le",
          sample_rate: VOICE_SAMPLE_RATE,
          num_channels: 1,
        };
        if (language !== null) config.language_hints = [language];
        socket.send(JSON.stringify(config));
        for (const chunk of chunks) {
          if (chunk.byteLength > 0) socket.send(chunk);
        }
        socket.send("");
      });

      socket.on("message", (data) => {
        let parsed: SonioxMessage;
        try {
          parsed = JSON.parse(rawToText(data)) as SonioxMessage;
        } catch {
          return;
        }
        if (typeof parsed.error_message === "string" && parsed.error_message.length > 0) {
          fail(new Error(`Soniox error: ${parsed.error_message}`));
          socket.close();
          return;
        }
        if (typeof parsed.error_code === "number" && parsed.error_code !== 0) {
          fail(new Error(`Soniox error ${String(parsed.error_code)}`));
          socket.close();
          return;
        }
        const { finalText, partialText } = extractTokens(parsed.tokens);
        if (finalText.length > 0) queue.push({ text: finalText, final: true });
        if (partialText.length > 0) queue.push({ text: partialText, final: false });
        if (parsed.finished === true) {
          state.ended = true;
          socket.close();
        }
        notify();
      });

      socket.on("error", (error) => {
        fail(error);
      });

      socket.on("close", (code) => {
        if (!state.ended && state.failure === null) {
          if (code === 1000 || code === 1005) state.ended = true;
          else fail(new Error(`Soniox connection closed (${String(code)})`));
          notify();
        }
      });

      try {
        for (;;) {
          while (queue.length > 0) {
            const next = queue.shift();
            if (next !== undefined) yield next;
          }
          if (state.failure !== null) throw state.failure;
          if (state.ended) break;
          await new Promise<void>((resolve) => {
            state.wake = resolve;
          });
        }
      } finally {
        deadline.removeEventListener("abort", onAbort);
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.terminate();
        }
      }
    },
  };
}

export function sonioxTts(options: SonioxOptions): TtsEngine {
  const env = options.env ?? {};
  const fetchFn = options.fetch ?? globalThis.fetch;
  const timeoutMs = options.ttsTimeoutMs ?? TTS_TIMEOUT_MS;
  const endpoint = (): string => options.ttsUrl ?? setting(env, SONIOX_TTS_URL_ENV) ?? DEFAULT_TTS_URL;
  const model = (): string => setting(env, SONIOX_TTS_MODEL_ENV) ?? DEFAULT_TTS_MODEL;
  const voice = (): string => setting(env, SONIOX_TTS_VOICE_ENV) ?? DEFAULT_TTS_VOICE;

  return {
    id: "soniox",
    backend: "api",
    remote: true,
    async check() {
      const key = await options.apiKey();
      return key === null || key.length === 0 ? { ready: false, reason: "not_chosen" } : { ready: true };
    },
    async *stream(text, { signal }) {
      const key = await options.apiKey();
      if (key === null || key.length === 0) throw new Error("no Soniox API key");

      for await (const sentence of text) {
        let response: Response;
        try {
          response = await fetchFn(endpoint(), {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: model(),
              text: sentence,
              voice: voice(),
              language: sentenceLanguage(sentence),
              audio_format: "pcm_s16le",
              sample_rate: DEFAULT_TTS_RATE,
            }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(sanitize(message, key), { cause: error });
        }
        if (!response.ok) {
          throw new Error(`Soniox TTS answered ${String(response.status)}`);
        }
        const file = Buffer.from(await response.arrayBuffer());
        if (file.length === 0) throw new Error("Soniox TTS sent no audio");
        if (file.length >= 12 && file.toString("ascii", 0, 4) === "RIFF" && file.toString("ascii", 8, 12) === "WAVE") {
          yield readWav(file);
        } else {
          const even = file.length - (file.length % 2);
          yield {
            audio: new Uint8Array(file.buffer, file.byteOffset, even),
            rate: DEFAULT_TTS_RATE,
          };
        }
      }
    },
  };
}
