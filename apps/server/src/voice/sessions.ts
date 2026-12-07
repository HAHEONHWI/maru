import { randomUUID } from "node:crypto";
import { VOICE_SESSION_MAX_BYTES, type VoiceEngineState } from "@chaeyn/maru-protocol";
import type { AccountLog } from "../accounts/accounts.js";
import { MethodError } from "../protocol/errors.js";
import { engineStates, noEngineError, readyEngines, survey, transcribe, type SttEngine, type Transcript } from "./registry.js";

export const VOICE_IDLE_MS = 30_000;

export type After = (ms: number, run: () => void) => () => void;

export interface VoiceOptions {
  readonly engines: readonly SttEngine[];
  readonly chosen?: ReadonlySet<string>;
  readonly after?: After;
  readonly log?: AccountLog;
}

export interface Voice {
  status(): Promise<{ stt: VoiceEngineState[] }>;
  open(connection: object, language: string | null): Promise<{ session: string }>;
  push(connection: object, session: string, audio: Uint8Array): void;
  close(connection: object, session: string): Promise<Transcript>;
  cancel(connection: object, session: string): void;
  drop(connection: object): void;
}

type Live =
  | {
      readonly state: "open";
      readonly id: string;
      readonly language: string | null;
      readonly chunks: Uint8Array[];
      bytes: number;
      stopIdle: () => void;
    }
  | { readonly state: "transcribing"; readonly id: string; readonly abort: AbortController };

const realAfter: After = (ms, run) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
};

export function createVoice(options: VoiceOptions): Voice {
  const chosen = options.chosen ?? new Set<string>();
  const after = options.after ?? realAfter;
  const live = new Map<object, Live>();

  const end = (connection: object): void => {
    const session = live.get(connection);
    if (session === undefined) return;
    live.delete(connection);
    if (session.state === "open") session.stopIdle();
    else session.abort.abort();
  };

  const idle = (connection: object, id: string): (() => void) =>
    after(VOICE_IDLE_MS, () => {
      if (live.get(connection)?.id === id) end(connection);
    });

  const owned = (connection: object, id: string): Live => {
    const session = live.get(connection);
    if (session?.id !== id) throw new MethodError("not_found", `no voice session ${id} on this connection`);
    return session;
  };

  const openSession = (connection: object, id: string): Extract<Live, { state: "open" }> => {
    const session = owned(connection, id);
    if (session.state !== "open") throw new MethodError("conflict", "the voice session is transcribing");
    return session;
  };

  return {
    async status() {
      return { stt: engineStates(await survey(options.engines, chosen)) };
    },

    async open(connection, language) {
      const surveyed = await survey(options.engines, chosen);
      if (readyEngines(surveyed).length === 0) throw noEngineError(surveyed);
      end(connection);
      const id = `stt-${randomUUID()}`;
      live.set(connection, { state: "open", id, language, chunks: [], bytes: 0, stopIdle: idle(connection, id) });
      return { session: id };
    },

    push(connection, id, audio) {
      const session = openSession(connection, id);
      if (session.bytes + audio.byteLength > VOICE_SESSION_MAX_BYTES) {
        throw new MethodError("conflict", "a voice session holds at most 5 minutes of audio");
      }
      session.chunks.push(audio);
      session.bytes += audio.byteLength;
      session.stopIdle();
      session.stopIdle = idle(connection, id);
    },

    async close(connection, id) {
      const session = openSession(connection, id);
      session.stopIdle();
      const transcribing: Live = { state: "transcribing", id, abort: new AbortController() };
      live.set(connection, transcribing);
      try {
        const surveyed = await survey(options.engines, chosen);
        const engines = readyEngines(surveyed);
        const first = engines[0];
        if (first === undefined) throw noEngineError(surveyed);
        if (transcribing.abort.signal.aborted) throw new MethodError("conflict", "the voice session was cancelled");
        if (session.bytes === 0) return { text: "", engine: first.id };
        return await transcribe(
          engines,
          session.chunks,
          { language: session.language, signal: transcribing.abort.signal },
          options.log,
        );
      } finally {
        if (live.get(connection) === transcribing) live.delete(connection);
      }
    },

    cancel(connection, id) {
      if (live.get(connection)?.id === id) end(connection);
    },

    drop(connection) {
      end(connection);
    },
  };
}
