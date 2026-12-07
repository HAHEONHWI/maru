import type { VoiceEngineState } from "@chaeyn/maru-protocol";
import type { AccountLog } from "../accounts/accounts.js";
import { MethodError } from "../protocol/errors.js";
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

export interface SttEngine {
  readonly id: string;
  readonly backend: VoiceBackend;
  readonly remote: boolean;
  check(): Promise<EngineCheck>;
  stream(audio: AsyncIterable<Uint8Array>, options: SttOptions): AsyncIterable<SttChunk>;
}

export interface Surveyed {
  readonly engine: SttEngine;
  readonly check: EngineCheck;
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

export function sttEngines(dataDir: string, env: NodeJS.ProcessEnv): readonly SttEngine[] {
  return [whisperCpp({ dataDir, env })];
}

export async function survey(engines: readonly SttEngine[], chosen: ReadonlySet<string>): Promise<readonly Surveyed[]> {
  const ordered = engines.toSorted((a, b) => VOICE_BACKENDS.indexOf(a.backend) - VOICE_BACKENDS.indexOf(b.backend));
  return Promise.all(
    ordered.map(async (engine) => ({
      engine,
      check: engine.remote && !chosen.has(engine.id) ? NOT_CHOSEN : await engine.check(),
    })),
  );
}

export function readyEngines(surveyed: readonly Surveyed[]): readonly SttEngine[] {
  return surveyed.flatMap(({ engine, check }) => (check.ready ? [engine] : []));
}

export function engineStates(surveyed: readonly Surveyed[]): VoiceEngineState[] {
  return surveyed.map(({ engine, check }) => ({
    engine: engine.id,
    backend: engine.backend,
    remote: engine.remote,
    ready: check.ready,
    reason: check.ready ? null : check.reason,
  }));
}

export function noEngineError(surveyed: readonly Surveyed[]): MethodError {
  const missing = surveyed.flatMap(({ engine, check }) => (check.ready ? [] : [`${engine.id}: ${REASON_TEXT[check.reason]}`]));
  const detail = missing.length === 0 ? "none is set up" : missing.join("; ");
  return new MethodError("unavailable", `No speech-to-text engine is ready on Maru Server (${detail}).`);
}

export async function transcribe(
  engines: readonly SttEngine[],
  audio: readonly Uint8Array[],
  options: SttOptions,
  log?: AccountLog,
): Promise<Transcript> {
  const failures: string[] = [];
  for (const engine of engines) {
    const started = performance.now();
    const outcome = (result: string): void => {
      log?.(result === "ok" ? "info" : "error", "voice-stt", {
        engine: engine.id,
        ms: String(Math.round(performance.now() - started)),
        outcome: result,
      });
    };
    try {
      const text = await finalText(engine.stream(replay(audio), options));
      outcome("ok");
      return { text, engine: engine.id };
    } catch (error) {
      if (options.signal.aborted) {
        outcome("cancelled");
        throw new MethodError("conflict", "the voice session was cancelled");
      }
      outcome("failed");
      failures.push(`${engine.id}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  throw new MethodError("unavailable", `Speech-to-text failed (${failures.join("; ")}).`);
}

export function replay(audio: readonly Uint8Array[]): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator]() {
      const chunks = audio[Symbol.iterator]();
      return { next: () => Promise.resolve(chunks.next()) };
    },
  };
}

async function finalText(chunks: AsyncIterable<SttChunk>): Promise<string> {
  let text = "";
  for await (const chunk of chunks) {
    if (chunk.final) text += chunk.text;
  }
  return text.trim();
}
