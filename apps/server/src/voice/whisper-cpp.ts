import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VOICE_SAMPLE_RATE } from "@chaeyn/maru-protocol";
import { resolveEngine } from "../engines/resolve.js";
import type { SttEngine } from "./registry.js";

export const WHISPER_CLI_ENV = "MARU_VOICE_WHISPER_CLI";
export const WHISPER_MODEL_ENV = "MARU_VOICE_WHISPER_MODEL";
const WHISPER_MODELS = ["ggml-large-v3-turbo.bin", "ggml-large-v3-turbo-q5_0.bin"] as const;
const WHISPER_BASE_TIMEOUT_MS = 120_000;

const BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
const OUTPUT_LIMIT = 1_048_576;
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
      const stdout = await run(found.cli, ["-m", found.model, "-f", "-", "-otxt", "-nt", "-np", "-l", language ?? "auto"], {
        input: [wavHeader(bytes), ...chunks],
        env: options.env,
        timeoutMs: baseTimeoutMs + Math.ceil((bytes / BYTES_PER_SECOND) * 2 * 1000),
        signal,
      });
      yield { text: spokenText(stdout), final: true };
    },
  };
}

function wavHeader(dataBytes: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(VOICE_SAMPLE_RATE, 24);
  header.writeUInt32LE(BYTES_PER_SECOND, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);
  return header;
}

function spokenText(stdout: string): string {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !MARKER_ONLY.test(line))
    .join(" ");
}

function setting(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

async function firstFile(paths: readonly string[]): Promise<string | undefined> {
  for (const path of paths) {
    try {
      if ((await stat(path)).isFile()) return path;
    } catch {
      continue;
    }
  }
  return undefined;
}

interface RunOptions {
  readonly input: readonly Uint8Array[];
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

function run(cli: string, args: readonly string[], options: RunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      cli,
      [...args],
      {
        encoding: "utf8",
        env: options.env,
        cwd: tmpdir(),
        timeout: options.timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: OUTPUT_LIMIT,
        signal: options.signal,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error === null) resolve(stdout);
        else reject(new Error(failure(error, stderr, options)));
      },
    );
    child.stdin?.on("error", () => undefined);
    for (const chunk of options.input) child.stdin?.write(chunk);
    child.stdin?.end();
  });
}

function failure(error: Error & { code?: unknown; killed?: boolean }, stderr: string, options: RunOptions): string {
  if (options.signal.aborted) return "cancelled";
  if (error.killed === true) return `whisper-cli took longer than ${String(Math.ceil(options.timeoutMs / 1000))} seconds`;
  if (typeof error.code !== "number") return "whisper-cli could not start";
  const last = stderr.split("\n").map((line) => line.trim()).filter((line) => line.length > 0).at(-1);
  const exited = `whisper-cli exited with code ${String(error.code)}`;
  return last === undefined ? exited : `${exited}: ${last.slice(0, 200)}`;
}
