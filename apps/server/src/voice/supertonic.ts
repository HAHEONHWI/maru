import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveEngine } from "../engines/resolve.js";
import { voiceDir } from "./install.js";
import { SHERPA_DIR, SUPERTONIC_DIR } from "./pinned.js";
import { firstFile, run, setting } from "./program.js";
import type { TtsEngine } from "./registry.js";
import { readWav } from "./wav.js";

export const SHERPA_TTS_ENV = "MARU_VOICE_SHERPA_TTS";
export const SUPERTONIC_DIR_ENV = "MARU_VOICE_SUPERTONIC_DIR";
const SHERPA_TTS = "sherpa-onnx-offline-tts";
const SUPERTONIC_TIMEOUT_MS = 60_000;

const NETWORKS = ["duration-predictor", "text-encoder", "vector-estimator", "vocoder"] as const;
const DATA_FILES = [
  ["tts-json", "tts.json"],
  ["unicode-indexer", "unicode_indexer.bin"],
  ["voice-style", "voice.bin"],
] as const;

export interface SupertonicOptions {
  readonly dataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

type Located =
  | { readonly ready: true; readonly cli: string; readonly model: readonly string[] }
  | { readonly ready: false; readonly reason: "not_installed" | "no_model" };

export function sentenceLanguage(sentence: string): "ko" | "ja" | "en" {
  if (/[\p{Script=Hangul}]/u.test(sentence)) return "ko";
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(sentence)) return "ja";
  return "en";
}

export function supertonic(options: SupertonicOptions): TtsEngine {
  const timeoutMs = options.timeoutMs ?? SUPERTONIC_TIMEOUT_MS;
  const locate = async (): Promise<Located> => {
    const installed = await firstFile([join(voiceDir(options.dataDir), SHERPA_DIR, "bin", SHERPA_TTS)]);
    const cli = await resolveEngine({ label: SHERPA_TTS, bin: setting(options.env, SHERPA_TTS_ENV) ?? installed ?? SHERPA_TTS }, options.env);
    if (!cli.found) return { ready: false, reason: "not_installed" };
    const dir = setting(options.env, SUPERTONIC_DIR_ENV) ?? join(voiceDir(options.dataDir), SUPERTONIC_DIR);
    const model: string[] = [];
    for (const network of NETWORKS) {
      const name = network.replaceAll("-", "_");
      const file = await firstFile([join(dir, `${name}.int8.onnx`), join(dir, `${name}.onnx`)]);
      if (file === undefined) return { ready: false, reason: "no_model" };
      model.push(`--supertonic-${network}=${file}`);
    }
    for (const [flag, name] of DATA_FILES) {
      const file = await firstFile([join(dir, name)]);
      if (file === undefined) return { ready: false, reason: "no_model" };
      model.push(`--supertonic-${flag}=${file}`);
    }
    return { ready: true, cli: cli.path, model };
  };
  return {
    id: "supertonic",
    backend: "builtin",
    remote: false,
    async check() {
      const found = await locate();
      return found.ready ? { ready: true } : { ready: false, reason: found.reason };
    },
    async *stream(text, { signal }) {
      const found = await locate();
      if (!found.ready) throw new Error(found.reason === "not_installed" ? `${SHERPA_TTS} is not installed` : "no Supertonic model");
      for await (const sentence of text) {
        const folder = await mkdtemp(join(tmpdir(), "maru-tts-"));
        let file: Buffer;
        try {
          const output = join(folder, "speech.wav");
          await run(SHERPA_TTS, found.cli, [...found.model, "--sid=0", `--lang=${sentenceLanguage(sentence)}`, `--output-filename=${output}`, "--", sentence], {
            env: options.env,
            timeoutMs,
            signal,
          });
          file = await readFile(output);
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
        yield readWav(file);
      }
    },
  };
}
