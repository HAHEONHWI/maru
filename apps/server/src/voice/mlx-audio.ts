import { join } from "node:path";
import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import { resolveEngine } from "../engines/resolve.js";
import { firstFile, run, setting } from "./program.js";
import type { SttEngine } from "./registry.js";
import { wavHeader } from "./wav.js";

export const MLX_AUDIO_CLI_ENV = "MARU_VOICE_MLX_AUDIO_CLI";
export const MLX_AUDIO_MODEL_ENV = "MARU_VOICE_MLX_AUDIO_MODEL";
export const MLX_AUDIO_DEFAULT_MODEL = "mlx-community/Qwen3-ASR-1.7B-8bit";

const MLX_AUDIO_CLI = "mlx_audio.stt.generate";
const MLX_BASE_TIMEOUT_MS = 120_000;
const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
const MODEL_REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  ko: "korean",
  en: "english",
  ja: "japanese",
  zh: "chinese",
  fr: "french",
  de: "german",
  es: "spanish",
};

export interface MlxAudioOptions {
  readonly dataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly baseTimeoutMs?: number;
}

type Located =
  | { readonly ready: true; readonly cli: string; readonly model: string }
  | { readonly ready: false; readonly reason: "not_installed" | "no_model" };

export function mlxLanguage(language: string | null): string {
  if (language === null) return "korean";
  return LANGUAGE_NAMES[language] ?? language;
}

export function mlxAudio(options: MlxAudioOptions): SttEngine {
  const baseTimeoutMs = options.baseTimeoutMs ?? MLX_BASE_TIMEOUT_MS;
  const locate = async (): Promise<Located> => {
    const cli = await resolveEngine(
      { label: MLX_AUDIO_CLI, bin: setting(options.env, MLX_AUDIO_CLI_ENV) ?? MLX_AUDIO_CLI },
      options.env,
    );
    if (!cli.found) return { ready: false, reason: "not_installed" };
    const given = setting(options.env, MLX_AUDIO_MODEL_ENV);
    if (given !== undefined) {
      if (MODEL_REPO_ID.test(given)) return { ready: true, cli: cli.path, model: given };
      const file = await firstFile([given, join(given, "config.json")]);
      if (file === undefined) return { ready: false, reason: "no_model" };
      return { ready: true, cli: cli.path, model: given };
    }
    const localDir = join(options.dataDir, "voice", "qwen3-asr");
    const config = await firstFile([join(localDir, "config.json")]);
    if (config === undefined) return { ready: false, reason: "no_model" };
    return { ready: true, cli: cli.path, model: localDir };
  };
  return {
    id: "mlx-audio",
    backend: "local",
    remote: false,
    async check() {
      const found = await locate();
      return found.ready ? { ready: true } : { ready: false, reason: found.reason };
    },
    async *stream(audio, { language, signal }) {
      const found = await locate();
      if (!found.ready) {
        throw new Error(found.reason === "not_installed" ? `${MLX_AUDIO_CLI} is not installed` : "no Qwen3-ASR model");
      }
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of audio) {
        chunks.push(chunk);
        bytes += chunk.byteLength;
      }
      const args = [
        "--model",
        found.model,
        "--audio",
        "/dev/stdin",
        "--language",
        mlxLanguage(language),
        "--temperature",
        "0.0",
        "--repetition-penalty",
        "1.0",
      ];
      const stdout = await run(MLX_AUDIO_CLI, found.cli, args, {
        input: [wavHeader(bytes), ...chunks],
        env: options.env,
        timeoutMs: baseTimeoutMs + Math.ceil((bytes / BYTES_PER_SECOND) * 2 * 1000),
        signal,
      });
      yield { text: parseTranscript(stdout), final: true };
    },
  };
}

function parseTranscript(stdout: string): string {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return "";
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null && "text" in parsed && typeof parsed.text === "string") {
      return parsed.text.trim();
    }
  } catch {
    return parsePlainTranscript(trimmed);
  }
  return parsePlainTranscript(trimmed);
}

function parsePlainTranscript(trimmed: string): string {
  const lines = trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const labeled = lines.findLast((line) => line.startsWith("Text:"));
  if (labeled !== undefined) return labeled.slice("Text:".length).trim();
  return lines.join(" ");
}
