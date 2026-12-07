import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { systemPath } from "../test/system-path.test-util.js";
import { replay, type TtsChunk, type TtsEngine } from "./registry.js";
import { sentenceLanguage, SHERPA_TTS_ENV, supertonic, SUPERTONIC_DIR_ENV } from "./supertonic.js";
import { writeSherpaStub, writeSupertonicModel } from "./voice-stubs.test-util.js";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface World {
  readonly dataDir: string;
  readonly bin: string;
  readonly cli: string;
  readonly model: string;
}

function world(): World {
  const root = mkdtempSync(join(tmpdir(), "maru-tts-test-"));
  folders.push(root);
  const dataDir = join(root, "data");
  const bin = join(root, "bin");
  const model = join(dataDir, "voice", "supertonic");
  mkdirSync(bin);
  writeSupertonicModel(model);
  const cli = writeSherpaStub(bin);
  return { dataDir, bin, cli, model };
}

function engine(at: World, env: NodeJS.ProcessEnv = {}): TtsEngine {
  return supertonic({ dataDir: at.dataDir, env: { HOME: at.dataDir, PATH: `${at.bin}:${systemPath()}`, ...env } });
}

async function spoken(tts: TtsEngine, sentences: string[], signal = new AbortController().signal): Promise<TtsChunk[]> {
  const chunks: TtsChunk[] = [];
  for await (const chunk of tts.stream(replay(sentences), { signal })) chunks.push(chunk);
  return chunks;
}

function calls(at: World): string[][] {
  return readFileSync(join(at.bin, "calls"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as string[]);
}

function outputs(at: World): string[] {
  return readFileSync(join(at.bin, "outputs"), "utf8").trim().split("\n");
}

describe("supertonic engine", () => {
  it("runs sherpa-onnx once per sentence with the model files, a language, and the sentence after --", async () => {
    const at = world();
    const chunks = await spoken(engine(at), ["Hello there.", "안녕하세요.", "-5 degrees."]);
    expect(chunks.map((chunk) => [chunk.rate, chunk.audio.byteLength])).toEqual([
      [44_100, 24],
      [44_100, 12],
      [44_100, 22],
    ]);
    const [first, second, third] = calls(at);
    expect(first).toEqual([
      `--supertonic-duration-predictor=${join(at.model, "duration_predictor.int8.onnx")}`,
      `--supertonic-text-encoder=${join(at.model, "text_encoder.int8.onnx")}`,
      `--supertonic-vector-estimator=${join(at.model, "vector_estimator.onnx")}`,
      `--supertonic-vocoder=${join(at.model, "vocoder.int8.onnx")}`,
      `--supertonic-tts-json=${join(at.model, "tts.json")}`,
      `--supertonic-unicode-indexer=${join(at.model, "unicode_indexer.bin")}`,
      `--supertonic-voice-style=${join(at.model, "voice.bin")}`,
      "--sid=0",
      "--lang=en",
      expect.stringMatching(/^--output-filename=.+speech\.wav$/),
      "--",
      "Hello there.",
    ]);
    expect(second?.slice(-4, -2)).toEqual(["--lang=ko", expect.any(String)]);
    expect(third?.at(-1)).toBe("-5 degrees.");
  });

  it("deletes the temporary folder after each sentence, also when the program fails", async () => {
    const at = world();
    await spoken(engine(at), ["Hello."]);
    await expect(spoken(engine(at), ["crash now."])).rejects.toThrow(
      "sherpa-onnx-offline-tts exited with code 3: model failed",
    );
    const written = outputs(at);
    expect(written).toHaveLength(2);
    for (const output of written) expect(existsSync(dirname(output))).toBe(false);
  });

  it("picks the language of each sentence from its script", () => {
    expect(sentenceLanguage("회의는 세 시입니다.")).toBe("ko");
    expect(sentenceLanguage("こんにちは")).toBe("ja");
    expect(sentenceLanguage("カタカナ")).toBe("ja");
    expect(sentenceLanguage("Meeting at 3 with 김 팀장.")).toBe("ko");
    expect(sentenceLanguage("Bonjour.")).toBe("en");
  });

  it("uses the program and model folder named in the environment", async () => {
    const at = world();
    const elsewhere = join(at.dataDir, "elsewhere");
    writeSupertonicModel(elsewhere);
    rmSync(at.model, { recursive: true });
    const named = supertonic({
      dataDir: at.dataDir,
      env: { HOME: at.dataDir, PATH: systemPath(), [SHERPA_TTS_ENV]: at.cli, [SUPERTONIC_DIR_ENV]: elsewhere },
    });
    await expect(named.check()).resolves.toEqual({ ready: true });
    await spoken(named, ["Hi."]);
    expect(calls(at)[0]?.[0]).toBe(`--supertonic-duration-predictor=${join(elsewhere, "duration_predictor.int8.onnx")}`);
  });

  it("reports not_installed without the program and no_model without every model file", async () => {
    const at = world();
    await expect(engine(at).check()).resolves.toEqual({ ready: true });
    rmSync(join(at.model, "voice.bin"));
    await expect(engine(at).check()).resolves.toEqual({ ready: false, reason: "no_model" });
    await expect(spoken(engine(at), ["Hi."])).rejects.toThrow("no Supertonic model");
    rmSync(at.cli);
    await expect(engine(at).check()).resolves.toEqual({ ready: false, reason: "not_installed" });
  });
});
