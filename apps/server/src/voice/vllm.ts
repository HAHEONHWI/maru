import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import type { FetchLike } from "../providers/types.js";
import type { SttChunk, SttEngine } from "./registry.js";
import { wavHeader } from "./wav.js";

const CHECK_TIMEOUT_MS = 3_000;
const BASE_TIMEOUT_MS = 60_000;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
const TTS_ONLY_HINT = /tts/i;
const ASR_HINT = /asr|whisper|transcri/i;

export interface VllmOptions {
  readonly address: () => string | null;
  readonly fetch?: FetchLike;
  readonly checkTimeoutMs?: number;
  readonly baseTimeoutMs?: number;
}

export function vllmStt(options: VllmOptions): SttEngine {
  const fetchFn = options.fetch ?? globalThis.fetch;
  const checkTimeoutMs = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const baseTimeoutMs = options.baseTimeoutMs ?? BASE_TIMEOUT_MS;
  const base = (): string => {
    const address = options.address();
    if (address === null) throw new Error("no GPU server address");
    return address.replace(/\/+$/, "");
  };
  const firstModel = async (signal: AbortSignal): Promise<string> => {
    const response = await fetchFn(`${base()}/v1/models`, { signal: AbortSignal.any([signal, AbortSignal.timeout(checkTimeoutMs)]) });
    if (!response.ok) throw new Error(`the GPU server answered ${String(response.status)}`);
    const id = modelId(await response.json());
    if (id === undefined) throw new Error("the GPU server serves no model");
    return id;
  };
  return {
    id: "vllm",
    backend: "gpu-server",
    remote: true,
    async check() {
      try {
        await firstModel(new AbortController().signal);
        return { ready: true };
      } catch {
        return { ready: false, reason: "unreachable" };
      }
    },
    async *stream(audio, { language, signal }) {
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of audio) {
        chunks.push(chunk);
        bytes += chunk.byteLength;
      }
      const model = await firstModel(signal);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(Buffer.concat([wavHeader(bytes), ...chunks]))], { type: "audio/wav" }), "speech.wav");
      form.append("model", model);
      form.append("temperature", "0");
      form.append("response_format", "json");
      if (language !== null) form.append("language", language);
      const timeoutMs = baseTimeoutMs + Math.ceil((bytes / BYTES_PER_SECOND) * 1000);
      const response = await fetchFn(`${base()}/v1/audio/transcriptions`, {
        method: "POST",
        body: form,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      if (!response.ok) throw new Error(`the GPU server answered ${String(response.status)}`);
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream") && response.body !== null) {
        yield* readSseTranscript(response.body);
        return;
      }
      const text = transcriptText(await response.json());
      if (text === undefined) throw new Error("the GPU server sent no transcript");
      yield { text, final: true };
    },
  };
}

async function* readSseTranscript(body: ReadableStream<Uint8Array>): AsyncIterable<SttChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let yieldedFinal = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split = buffer.indexOf("\n");
      while (split !== -1) {
        const line = buffer.slice(0, split).trim();
        buffer = buffer.slice(split + 1);
        split = buffer.indexOf("\n");
        if (!line.startsWith("data:")) continue;
        const payload = line.slice("data:".length).trim();
        if (payload === "" || payload === "[DONE]") continue;
        const chunk = parseSsePayload(payload);
        if (chunk === undefined) continue;
        if (chunk.final) {
          yieldedFinal = true;
          yield chunk;
        } else {
          accumulated += chunk.text;
          yield { text: accumulated, final: false };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (!yieldedFinal) yield { text: accumulated, final: true };
}

function parseSsePayload(payload: string): SttChunk | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  if (record.type === "transcript.text.done" && typeof record.text === "string") {
    return { text: record.text, final: true };
  }
  if (typeof record.delta === "string") {
    return { text: record.delta, final: false };
  }
  if (typeof record.text === "string") {
    return { text: record.text, final: record.type !== "transcript.text.delta" };
  }
  return undefined;
}

function modelId(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) return undefined;
  const ids: string[] = [];
  for (const item of body.data as unknown[]) {
    if (typeof item === "object" && item !== null && "id" in item && typeof item.id === "string" && item.id.length > 0) {
      ids.push(item.id);
    }
  }
  return ids.find((id) => ASR_HINT.test(id)) ?? ids.find((id) => !TTS_ONLY_HINT.test(id)) ?? ids[0];
}

function transcriptText(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("text" in body) || typeof body.text !== "string") return undefined;
  return body.text;
}
