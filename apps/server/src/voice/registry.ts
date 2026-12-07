import type { VoiceEngineState } from "@chaeyn/maru-protocol";
import type { AccountLog } from "../accounts/accounts.js";
import { MethodError } from "../protocol/errors.js";
import type { FetchLike } from "../providers/types.js";
import { mlxAudio } from "./mlx-audio.js";
import { qwen3Tts } from "./qwen3-tts.js";
import { sonioxStt, sonioxTts } from "./soniox.js";
import { supertonic } from "./supertonic.js";
import { vllmStt } from "./vllm.js";
import { whisperCpp } from "./whisper-cpp.js";

const VOICE_BACKENDS = ["gpu-server", "local", "api"] as const;
export type VoiceBackend = (typeof VOICE_BACKENDS)[number];

export type VoiceUnreadyReason = "not_installed" | "no_model" | "not_chosen" | "unreachable";

export type EngineCheck = { readonly ready: true } | { readonly ready: false; readonly reason: VoiceUnreadyReason };

export interface SttOptions {
  readonly language: string | null;
  readonly signal: AbortSignal;
}

export interface SttChunk {
  readonly text: string;
  readonly final: boolean;
}

export interface TtsOptions {
  readonly signal: AbortSignal;
}

export interface TtsChunk {
  readonly audio: Uint8Array;
  readonly rate: number;
}

interface Engine {
  readonly id: string;
  readonly backend: VoiceBackend;
  readonly remote: boolean;
  check(): Promise<EngineCheck>;
}

export interface SttEngine extends Engine {
  stream(audio: AsyncIterable<Uint8Array>, options: SttOptions): AsyncIterable<SttChunk>;
}

export interface TtsEngine extends Engine {
  stream(text: AsyncIterable<string>, options: TtsOptions): AsyncIterable<TtsChunk>;
}

export interface Surveyed<E extends Engine = SttEngine> {
  readonly engine: E;
  readonly check: EngineCheck;
}

export interface VoiceEngines {
  readonly stt: readonly SttEngine[];
  readonly tts: readonly TtsEngine[];
}

export interface Transcript {
  readonly text: string;
  readonly engine: string;
}

const NOT_CHOSEN: EngineCheck = { ready: false, reason: "not_chosen" };

const REASON_TEXT: Readonly<Record<VoiceUnreadyReason, string>> = {
  not_installed: "not installed",
  no_model: "no model",
  not_chosen: "not chosen in Settings",
  unreachable: "unreachable",
};

export interface VoiceEngineConfig {
  readonly dataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly gpuServer: () => string | null;
  readonly sonioxKey?: () => Promise<string | null>;
  readonly fetch?: FetchLike;
}

export function voiceEngines(config: VoiceEngineConfig): VoiceEngines {
  const { dataDir, env, gpuServer, fetch } = config;
  const platform = config.platform ?? process.platform;
  const sonioxKey = config.sonioxKey ?? (() => Promise.resolve(null));
  return {
    stt: [
      vllmStt({ address: gpuServer, ...(fetch === undefined ? {} : { fetch }) }),
      ...(platform === "darwin" ? [mlxAudio({ dataDir, env })] : []),
      whisperCpp({ dataDir, env }),
      sonioxStt({ apiKey: sonioxKey, env }),
    ],
    tts: [
      qwen3Tts({ address: gpuServer, env, ...(fetch === undefined ? {} : { fetch }) }),
      supertonic({ dataDir, env }),
      sonioxTts({ apiKey: sonioxKey, env, ...(fetch === undefined ? {} : { fetch }) }),
    ],
  };
}

export async function survey<E extends Engine>(engines: readonly E[], chosen: ReadonlySet<string>): Promise<readonly Surveyed<E>[]> {
  const ordered = engines.toSorted((a, b) => VOICE_BACKENDS.indexOf(a.backend) - VOICE_BACKENDS.indexOf(b.backend));
  return Promise.all(
    ordered.map(async (engine) => ({
      engine,
      check: engine.remote && !chosen.has(engine.id) ? NOT_CHOSEN : await engine.check(),
    })),
  );
}

export function readyEngines<E extends Engine>(surveyed: readonly Surveyed<E>[]): readonly E[] {
  return surveyed.flatMap(({ engine, check }) => (check.ready ? [engine] : []));
}

export function engineStates(surveyed: readonly Surveyed<Engine>[]): VoiceEngineState[] {
  return surveyed.map(({ engine, check }) => ({
    engine: engine.id,
    backend: engine.backend,
    remote: engine.remote,
    ready: check.ready,
    reason: check.ready ? null : check.reason,
  }));
}

export function noEngineError(surveyed: readonly Surveyed<Engine>[], kind = "speech-to-text"): MethodError {
  const missing = surveyed.flatMap(({ engine, check }) => (check.ready ? [] : [`${engine.id}: ${REASON_TEXT[check.reason]}`]));
  const detail = missing.length === 0 ? "none is set up" : missing.join("; ");
  return new MethodError("unavailable", `No ${kind} engine is ready on Maru Server (${detail}).`);
}

export async function transcribe(
  engines: readonly SttEngine[],
  audio: readonly Uint8Array[],
  options: SttOptions,
  log?: AccountLog,
  onPartial?: (partial: Transcript) => void,
): Promise<Transcript> {
  const { value, engine } = await firstSuccess(engines, "stt", options.signal, log, (next) =>
    finalText(next.stream(replay(audio), options), next.id, onPartial),
  );
  return { text: value, engine: engine.id };
}

export async function speak(
  engines: readonly TtsEngine[],
  sentence: string,
  options: TtsOptions,
  log?: AccountLog,
): Promise<readonly TtsChunk[]> {
  const { value } = await firstSuccess(engines, "tts", options.signal, log, (next) => collect(next.stream(replay([sentence]), options)));
  return value;
}

const KIND_TEXT = { stt: "Speech-to-text", tts: "Text-to-speech" } as const;

async function firstSuccess<E extends Engine, T>(
  engines: readonly E[],
  kind: keyof typeof KIND_TEXT,
  signal: AbortSignal,
  log: AccountLog | undefined,
  run: (engine: E) => Promise<T>,
): Promise<{ readonly value: T; readonly engine: E }> {
  const failures: string[] = [];
  for (const engine of engines) {
    const started = performance.now();
    const outcome = (result: string): void => {
      log?.(result === "ok" ? "info" : "error", `voice-${kind}`, {
        engine: engine.id,
        ms: String(Math.round(performance.now() - started)),
        outcome: result,
      });
    };
    try {
      const value = await run(engine);
      outcome("ok");
      return { value, engine };
    } catch (error) {
      if (signal.aborted) {
        outcome("cancelled");
        throw new MethodError("conflict", "the voice session was cancelled");
      }
      outcome("failed");
      failures.push(`${engine.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  throw new MethodError("unavailable", `${KIND_TEXT[kind]} failed (${failures.join("; ")}).`);
}

export function replay<T>(items: readonly T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      const chunks = items[Symbol.iterator]();
      return { next: () => Promise.resolve(chunks.next()) };
    },
  };
}

async function finalText(
  chunks: AsyncIterable<SttChunk>,
  engine: string,
  onPartial?: (partial: Transcript) => void,
): Promise<string> {
  let text = "";
  for await (const chunk of chunks) {
    if (chunk.final) {
      text += chunk.text;
    } else if (onPartial !== undefined) {
      const preview = (text + chunk.text).trim();
      if (preview.length > 0) onPartial({ text: preview, engine });
    }
  }
  return text.trim();
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}
