import { describe, expect, it } from "vitest";
import { MethodError } from "../protocol/errors.js";
import { engineStates, readyEngines, survey, transcribe, type EngineCheck, type SttEngine, type VoiceBackend } from "./registry.js";

interface Fake extends SttEngine {
  readonly checked: number[];
  readonly heard: Uint8Array[][];
}

function fake(
  id: string,
  backend: VoiceBackend,
  answer: { readonly remote?: boolean; readonly check?: EngineCheck; readonly text?: string; readonly fails?: string } = {},
): Fake {
  const checked: number[] = [];
  const heard: Uint8Array[][] = [];
  return {
    id,
    backend,
    remote: answer.remote ?? false,
    checked,
    heard,
    check() {
      checked.push(1);
      return Promise.resolve(answer.check ?? { ready: true });
    },
    async *stream(audio) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of audio) chunks.push(chunk);
      heard.push(chunks);
      if (answer.fails !== undefined) throw new Error(answer.fails);
      yield { text: " partial", final: false };
      yield { text: ` ${answer.text ?? id} `, final: true };
    },
  };
}

const AUDIO = [Uint8Array.of(1, 2), Uint8Array.of(3, 4)];

function options(): { language: null; signal: AbortSignal } {
  return { language: null, signal: new AbortController().signal };
}

describe("voice registry", () => {
  it("picks gpu-server engines, then local ones, then api ones", async () => {
    const api = fake("soniox", "api", { remote: true });
    const local = fake("whisper-cpp", "local");
    const gpu = fake("qwen3-asr", "gpu-server", { remote: true });
    const surveyed = await survey([api, local, gpu], new Set(["soniox", "qwen3-asr"]));
    expect(readyEngines(surveyed).map((engine) => engine.id)).toEqual(["qwen3-asr", "whisper-cpp", "soniox"]);
  });

  it("skips a remote engine the person has not chosen without asking it anything", async () => {
    const gpu = fake("qwen3-asr", "gpu-server", { remote: true });
    const local = fake("whisper-cpp", "local");
    const surveyed = await survey([gpu, local], new Set());
    expect(engineStates(surveyed)).toEqual([
      { engine: "qwen3-asr", backend: "gpu-server", remote: true, ready: false, reason: "not_chosen" },
      { engine: "whisper-cpp", backend: "local", remote: false, ready: true, reason: null },
    ]);
    await transcribe(readyEngines(surveyed), AUDIO, options());
    expect(gpu.checked).toEqual([]);
    expect(gpu.heard).toEqual([]);
  });

  it("reports why an engine is not ready", async () => {
    const surveyed = await survey([fake("whisper-cpp", "local", { check: { ready: false, reason: "no_model" } })], new Set());
    expect(readyEngines(surveyed)).toEqual([]);
    expect(engineStates(surveyed)).toEqual([
      { engine: "whisper-cpp", backend: "local", remote: false, ready: false, reason: "no_model" },
    ]);
  });

  it("joins the final text of the first engine that answers", async () => {
    const result = await transcribe([fake("whisper-cpp", "local", { text: "Hello there." })], AUDIO, options());
    expect(result).toEqual({ text: "Hello there.", engine: "whisper-cpp" });
  });

  it("gives the same audio to the next engine when one fails", async () => {
    const broken = fake("qwen3-asr", "gpu-server", { fails: "connection refused" });
    const local = fake("whisper-cpp", "local", { text: "Hello there." });
    const result = await transcribe([broken, local], AUDIO, options());
    expect(result).toEqual({ text: "Hello there.", engine: "whisper-cpp" });
    expect(broken.heard).toEqual([AUDIO]);
    expect(local.heard).toEqual([AUDIO]);
  });

  it("answers one error naming every engine when all of them fail", async () => {
    const engines = [fake("qwen3-asr", "gpu-server", { fails: "connection refused" }), fake("whisper-cpp", "local", { fails: "exit 1" })];
    const failed = await transcribe(engines, AUDIO, options()).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(MethodError);
    expect(failed).toMatchObject({ code: "unavailable" });
    expect((failed as Error).message).toContain("qwen3-asr: connection refused");
    expect((failed as Error).message).toContain("whisper-cpp: exit 1");
  });

  it("stops at the first failure once the session is cancelled", async () => {
    const abort = new AbortController();
    const first = fake("qwen3-asr", "gpu-server", { fails: "aborted" });
    const second = fake("whisper-cpp", "local");
    abort.abort();
    const failed = await transcribe([first, second], AUDIO, { language: null, signal: abort.signal }).catch((error: unknown) => error);
    expect(failed).toMatchObject({ code: "conflict" });
    expect(second.heard).toEqual([]);
  });

  it("logs the engine and the outcome, never the words", async () => {
    const lines: Readonly<Record<string, string>>[] = [];
    await transcribe([fake("whisper-cpp", "local", { text: "secret words" })], AUDIO, options(), (_level, _event, fields) => {
      lines.push(fields);
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ engine: "whisper-cpp", outcome: "ok" });
    expect(JSON.stringify(lines)).not.toContain("secret");
  });

  it("forwards partial chunks from streaming engines and falls back through gpu-server -> local -> api", async () => {
    const partials: { text: string; engine: string }[] = [];
    const gpu = fake("vllm", "gpu-server", { remote: true, fails: "offline" });
    const local = fake("whisper-cpp", "local", { fails: "exit 1" });
    const api = fake("soniox", "api", { remote: true, text: "from api" });
    const result = await transcribe([gpu, local, api], AUDIO, options(), undefined, (partial) => partials.push(partial));
    expect(result).toEqual({ text: "from api", engine: "soniox" });
    expect(partials).toEqual([{ text: "partial", engine: "soniox" }]);
  });
});
