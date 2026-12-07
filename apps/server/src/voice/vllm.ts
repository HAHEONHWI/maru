import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import type { SttEngine } from "./registry.js";
import { wavHeader } from "./wav.js";

const CHECK_TIMEOUT_MS = 3_000;
const BASE_TIMEOUT_MS = 60_000;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;

export interface VllmOptions {
  readonly address: () => string | null;
  readonly checkTimeoutMs?: number;
  readonly baseTimeoutMs?: number;
}

export function vllmStt(options: VllmOptions): SttEngine {
  const checkTimeoutMs = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  const baseTimeoutMs = options.baseTimeoutMs ?? BASE_TIMEOUT_MS;
  const base = (): string => {
    const address = options.address();
    if (address === null) throw new Error("no GPU server address");
    return address.replace(/\/+$/, "");
  };
  const firstModel = async (signal: AbortSignal): Promise<string> => {
    const response = await fetch(`${base()}/v1/models`, { signal: AbortSignal.any([signal, AbortSignal.timeout(checkTimeoutMs)]) });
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
      const response = await fetch(`${base()}/v1/audio/transcriptions`, {
        method: "POST",
        body: form,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      if (!response.ok) throw new Error(`the GPU server answered ${String(response.status)}`);
      const text = transcriptText(await response.json());
      if (text === undefined) throw new Error("the GPU server sent no transcript");
      yield { text, final: true };
    },
  };
}

function modelId(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) return undefined;
  const first: unknown = body.data[0];
  if (typeof first !== "object" || first === null || !("id" in first) || typeof first.id !== "string") return undefined;
  return first.id;
}

function transcriptText(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("text" in body) || typeof body.text !== "string") return undefined;
  return body.text;
}
