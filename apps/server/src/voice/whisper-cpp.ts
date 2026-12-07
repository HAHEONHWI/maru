import { join } from "node:path";
import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import { resolveEngine } from "../engines/resolve.js";
import type { SttEngine } from "./registry.js";
import { firstFile, run, setting } from "./program.js";
import { wavHeader } from "./wav.js";

export const WHISPER_CLI_ENV = "MARU_VOICE_WHISPER_CLI";
export const WHISPER_MODEL_ENV = "MARU_VOICE_WHISPER_MODEL";
const WHISPER_MODELS = ["ggml-large-v3-turbo.bin", "ggml-large-v3-turbo-q5_0.bin"] as const;
const WHISPER_BASE_TIMEOUT_MS = 120_000;

const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
const MARKER_ONLY = /^(?:\[[^\]]*\]|\([^)]*\)|\s)*$/;

export interface WhisperCppOptions {
  readonly dataDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly baseTimeoutMs?: number;
}

type Located =
  | { readonly ready: true; readonly cli: string; readonly model: string }
  | { readonly ready: false; readonly reason: "not_installed" | "no_model" };

export function whisperCpp(options: WhisperCppOptions): SttEngine {
  const baseTimeoutMs = options.baseTimeoutMs ?? WHISPER_BASE_TIMEOUT_MS;
  const locate = async (): Promise<Located> => {
    const cli = await resolveEngine({ label: "whisper-cli", bin: setting(options.env, WHISPER_CLI_ENV) ?? "whisper-cli" }, options.env);
    if (!cli.found) return { ready: false, reason: "not_installed" };
    const given = setting(options.env, WHISPER_MODEL_ENV);
    const model = await firstFile(given === undefined ? WHISPER_MODELS.map((name) => join(options.dataDir, "voice", name)) : [given]);
    if (model === undefined) return { ready: false, reason: "no_model" };
    return { ready: true, cli: cli.path, model };
  };
  return {
    id: "whisper-cpp",
    backend: "local",
    remote: false,
    async check() {
      const found = await locate();
      return found.ready ? { ready: true } : { ready: false, reason: found.reason };
    },
    async *stream(audio, { language, signal }) {
      const found = await locate();
      if (!found.ready) throw new Error(found.reason === "not_installed" ? "whisper-cli is not installed" : "no whisper model");
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of audio) {
        chunks.push(chunk);
        bytes += chunk.byteLength;
      }
      const stdout = await run("whisper-cli", found.cli, ["-m", found.model, "-f", "-", "-otxt", "-nt", "-np", "-l", language ?? "auto"], {
        input: [wavHeader(bytes), ...chunks],
        env: options.env,
        timeoutMs: baseTimeoutMs + Math.ceil((bytes / BYTES_PER_SECOND) * 2 * 1000),
        signal,
      });
      yield { text: spokenText(stdout), final: true };
    },
  };
}

function spokenText(stdout: string): string {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !MARKER_ONLY.test(line))
    .join(" ");
}
