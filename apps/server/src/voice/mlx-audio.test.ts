import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { systemPath } from "../test/system-path.test-util.js";
import { MLX_AUDIO_CLI_ENV, MLX_AUDIO_DEFAULT_MODEL, MLX_AUDIO_MODEL_ENV, mlxAudio, mlxLanguage } from "./mlx-audio.js";
import { replay, type SttEngine } from "./registry.js";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface World {
  readonly root: string;
  readonly dataDir: string;
  readonly bin: string;
  readonly cli: string;
  readonly modelDir: string;
}

function world(script: string): World {
  const root = mkdtempSync(join(tmpdir(), "maru-mlx-"));
  folders.push(root);
  const dataDir = join(root, "data");
  const bin = join(root, "bin");
  const modelDir = join(dataDir, "voice", "qwen3-asr");
  mkdirSync(modelDir, { recursive: true });
  mkdirSync(bin);
  const cli = join(bin, "mlx_audio.stt.generate");
  writeFileSync(cli, `#!/bin/sh\n${script}\n`);
  chmodSync(cli, 0o755);
  writeFileSync(join(modelDir, "config.json"), "{}");
  return { root, dataDir, bin, cli, modelDir };
}

function engine(at: World, env: NodeJS.ProcessEnv = {}, baseTimeoutMs?: number): SttEngine {
  return mlxAudio({
    dataDir: at.dataDir,
    env: { HOME: at.root, PATH: `${at.bin}:${systemPath()}`, ...env },
    ...(baseTimeoutMs === undefined ? {} : { baseTimeoutMs }),
  });
}

async function hear(stt: SttEngine, chunks: readonly Uint8Array[], language: string | null = null, signal = new AbortController().signal): Promise<string> {
  let text = "";
  for await (const chunk of stt.stream(replay(chunks), { language, signal })) text += chunk.text;
  return text;
}

const RECORD = 'here=$(dirname "$0"); printf "%s\\n" "$@" > "$here/args.txt"; cat > "$here/stdin.bin"';

describe("mlx-audio Qwen3-ASR engine", () => {
  it("writes a 16 kHz mono WAV to stdin with Korean defaults for language, temperature, and repetition penalty", async () => {
    const at = world(`${RECORD}; printf '{"text": " 안녕하세요. "}\\n'`);
    const pcm = [Uint8Array.of(1, 0, 2, 0), Uint8Array.of(3, 0)];
    await expect(hear(engine(at), pcm)).resolves.toBe("안녕하세요.");
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").trim().split("\n")).toEqual([
      "--model",
      at.modelDir,
      "--audio",
      "/dev/stdin",
      "--language",
      "korean",
      "--temperature",
      "0.0",
      "--repetition-penalty",
      "1.0",
    ]);
    const sent = readFileSync(join(at.bin, "stdin.bin"));
    expect(sent.length).toBe(44 + 6);
    expect(sent.toString("ascii", 0, 4)).toBe("RIFF");
    expect(sent.readUInt32LE(24)).toBe(16_000);
    expect([...sent.subarray(44)]).toEqual([1, 0, 2, 0, 3, 0]);
  });

  it("maps explicit language codes and defaults null to korean", async () => {
    expect(mlxLanguage(null)).toBe("korean");
    expect(mlxLanguage("ko")).toBe("korean");
    expect(mlxLanguage("en")).toBe("english");
    expect(mlxLanguage("ja")).toBe("japanese");
    expect(mlxLanguage("zh")).toBe("chinese");
    expect(mlxLanguage("pt")).toBe("pt");

    const at = world(`${RECORD}; echo 'Hello there.'`);
    await expect(hear(engine(at), [Uint8Array.of(0, 0)], "en")).resolves.toBe("Hello there.");
    const args = readFileSync(join(at.bin, "args.txt"), "utf8").trim().split("\n");
    expect(args[args.indexOf("--language") + 1]).toBe("english");
  });

  it("parses JSON, verbose Text: output, plain text, and empty silence", async () => {
    const verbose = world(`cat > /dev/null; printf 'Loading model...\\nText: 반갑습니다.\\n'`);
    await expect(hear(engine(verbose), [Uint8Array.of(0, 0)])).resolves.toBe("반갑습니다.");

    const silent = world("cat > /dev/null");
    await expect(hear(engine(silent), [Uint8Array.of(0, 0)])).resolves.toBe("");
  });

  it("fails with exit code and last error line, honors timeouts and cancellation", async () => {
    const failing = world("cat > /dev/null; echo 'load ok' >&2; echo 'fatal: out of memory' >&2; exit 2");
    await expect(hear(engine(failing), [Uint8Array.of(0, 0)])).rejects.toThrow(
      "mlx_audio.stt.generate exited with code 2: fatal: out of memory",
    );

    const slow = world("exec sleep 30");
    await expect(hear(engine(slow, {}, 200), [])).rejects.toThrow("mlx_audio.stt.generate took longer than 1 seconds");

    const abort = new AbortController();
    setTimeout(() => {
      abort.abort();
    }, 100);
    await expect(hear(engine(slow), [Uint8Array.of(0, 0)], null, abort.signal)).rejects.toThrow("cancelled");
  });

  it("checks CLI installation and local or repo-id model configuration", async () => {
    const at = world(RECORD);
    await expect(engine(at).check()).resolves.toEqual({ ready: true });
    await expect(engine(at, { PATH: `${join(at.root, "empty")}:${systemPath()}` }).check()).resolves.toEqual({
      ready: false,
      reason: "not_installed",
    });
    await expect(engine(at, { PATH: systemPath(), [MLX_AUDIO_CLI_ENV]: at.cli }).check()).resolves.toEqual({ ready: true });

    rmSync(join(at.modelDir, "config.json"));
    await expect(engine(at).check()).resolves.toEqual({ ready: false, reason: "no_model" });
    await expect(hear(engine(at), [Uint8Array.of(0, 0)])).rejects.toThrow("no Qwen3-ASR model");

    await expect(engine(at, { [MLX_AUDIO_MODEL_ENV]: MLX_AUDIO_DEFAULT_MODEL }).check()).resolves.toEqual({ ready: true });
    await hear(engine(at, { [MLX_AUDIO_MODEL_ENV]: MLX_AUDIO_DEFAULT_MODEL }), [Uint8Array.of(0, 0)]);
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").split("\n").slice(0, 2)).toEqual([
      "--model",
      MLX_AUDIO_DEFAULT_MODEL,
    ]);

    await expect(engine(at, { [MLX_AUDIO_MODEL_ENV]: join(at.root, "missing-model") }).check()).resolves.toEqual({
      ready: false,
      reason: "no_model",
    });
  });
});
