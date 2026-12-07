import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { systemPath } from "../test/system-path.test-util.js";
import { replay, type SttEngine } from "./registry.js";
import { whisperCpp, WHISPER_CLI_ENV, WHISPER_MODEL_ENV } from "./whisper-cpp.js";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface World {
  readonly root: string;
  readonly dataDir: string;
  readonly bin: string;
  readonly cli: string;
  readonly model: string;
}

function world(script: string): World {
  const root = mkdtempSync(join(tmpdir(), "maru-voice-"));
  folders.push(root);
  const dataDir = join(root, "data");
  const bin = join(root, "bin");
  mkdirSync(join(dataDir, "voice"), { recursive: true });
  mkdirSync(bin);
  const cli = join(bin, "whisper-cli");
  writeFileSync(cli, `#!/bin/sh\n${script}\n`);
  chmodSync(cli, 0o755);
  const model = join(dataDir, "voice", "ggml-large-v3-turbo-q5_0.bin");
  writeFileSync(model, "model");
  return { root, dataDir, bin, cli, model };
}

function engine(at: World, env: NodeJS.ProcessEnv = {}, baseTimeoutMs?: number): SttEngine {
  return whisperCpp({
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

describe("whisper-cpp engine", () => {
  it("writes the audio as a 16 kHz mono WAV to standard input with a fixed argument list", async () => {
    const at = world(`${RECORD}; printf '\\n And so, my fellow Americans.\\n'`);
    const pcm = [Uint8Array.of(1, 0, 2, 0), Uint8Array.of(3, 0)];
    await expect(hear(engine(at), pcm)).resolves.toBe("And so, my fellow Americans.");
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").trim().split("\n")).toEqual([
      "-m", at.model, "-f", "-", "-otxt", "-nt", "-np", "-l", "auto",
    ]);
    const sent = readFileSync(join(at.bin, "stdin.bin"));
    expect(sent.length).toBe(44 + 6);
    expect(sent.toString("ascii", 0, 4)).toBe("RIFF");
    expect(sent.readUInt32LE(4)).toBe(36 + 6);
    expect(sent.toString("ascii", 8, 16)).toBe("WAVEfmt ");
    expect(sent.readUInt32LE(16)).toBe(16);
    expect(sent.readUInt16LE(20)).toBe(1);
    expect(sent.readUInt16LE(22)).toBe(1);
    expect(sent.readUInt32LE(24)).toBe(16_000);
    expect(sent.readUInt32LE(28)).toBe(32_000);
    expect(sent.readUInt16LE(32)).toBe(2);
    expect(sent.readUInt16LE(34)).toBe(16);
    expect(sent.toString("ascii", 36, 40)).toBe("data");
    expect(sent.readUInt32LE(40)).toBe(6);
    expect([...sent.subarray(44)]).toEqual([1, 0, 2, 0, 3, 0]);
  });

  it("passes a chosen language", async () => {
    const at = world(`${RECORD}; echo ' 안녕하세요.'`);
    await expect(hear(engine(at), [Uint8Array.of(0, 0)], "ko")).resolves.toBe("안녕하세요.");
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").trim().split("\n").slice(-2)).toEqual(["-l", "ko"]);
  });

  it("removes segments that are only markers such as [BLANK_AUDIO]", async () => {
    const silent = world(`cat > /dev/null; printf '\\n [BLANK_AUDIO]\\n (music)\\n'`);
    await expect(hear(engine(silent), [Uint8Array.of(0, 0)])).resolves.toBe("");
    const mixed = world(`cat > /dev/null; printf ' Hello there.\\n [BLANK_AUDIO]\\n See you [soon].\\n'`);
    await expect(hear(engine(mixed), [Uint8Array.of(0, 0)])).resolves.toBe("Hello there. See you [soon].");
  });

  it("fails with the exit code and the last error line", async () => {
    const at = world("cat > /dev/null; echo 'loading model' >&2; echo 'error: failed to read audio data' >&2; exit 3");
    await expect(hear(engine(at), [Uint8Array.of(0, 0)])).rejects.toThrow(
      "whisper-cli exited with code 3: error: failed to read audio data",
    );
  });

  it("stops a run that takes longer than its time limit", async () => {
    const at = world("exec sleep 30");
    const started = Date.now();
    await expect(hear(engine(at, {}, 200), [])).rejects.toThrow("whisper-cli took longer than 1 seconds");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("adds twice the audio length to the time limit", async () => {
    const at = world("cat > /dev/null; sleep 1; echo ' done'");
    await expect(hear(engine(at, {}, 200), [])).rejects.toThrow("whisper-cli took longer than");
    await expect(hear(engine(at, {}, 200), [new Uint8Array(3 * 32_000)])).resolves.toBe("done");
  });

  it("stops the program when the session is cancelled", async () => {
    const at = world("exec sleep 30");
    const abort = new AbortController();
    setTimeout(() => {
      abort.abort();
    }, 100);
    const started = Date.now();
    await expect(hear(engine(at), [Uint8Array.of(0, 0)], null, abort.signal)).rejects.toThrow("cancelled");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("finds whisper-cli on PATH or at MARU_VOICE_WHISPER_CLI and reports not_installed otherwise", async () => {
    const at = world("exit 0");
    await expect(engine(at).check()).resolves.toEqual({ ready: true });
    await expect(engine(at, { PATH: `${join(at.root, "empty")}:${systemPath()}` }).check()).resolves.toEqual({ ready: false, reason: "not_installed" });
    await expect(engine(at, { PATH: systemPath(), [WHISPER_CLI_ENV]: at.cli }).check()).resolves.toEqual({ ready: true });
    await expect(engine(at, { [WHISPER_CLI_ENV]: join(at.root, "missing", "whisper-cli") }).check()).resolves.toEqual({
      ready: false,
      reason: "not_installed",
    });
  });

  it("reports no_model without a model and prefers the full model in the voice folder", async () => {
    const at = world(RECORD);
    await expect(engine(at, { [WHISPER_MODEL_ENV]: join(at.root, "missing.bin") }).check()).resolves.toEqual({
      ready: false,
      reason: "no_model",
    });
    rmSync(at.model);
    await expect(engine(at).check()).resolves.toEqual({ ready: false, reason: "no_model" });
    await expect(hear(engine(at), [Uint8Array.of(0, 0)])).rejects.toThrow("no whisper model");

    const full = join(at.dataDir, "voice", "ggml-large-v3-turbo.bin");
    writeFileSync(full, "model");
    writeFileSync(at.model, "model");
    await hear(engine(at), [Uint8Array.of(0, 0)]);
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").split("\n").slice(0, 2)).toEqual(["-m", full]);

    const given = join(at.root, "given.bin");
    writeFileSync(given, "model");
    await hear(engine(at, { [WHISPER_MODEL_ENV]: given }), [Uint8Array.of(0, 0)]);
    expect(readFileSync(join(at.bin, "args.txt"), "utf8").split("\n").slice(0, 2)).toEqual(["-m", given]);
  });
});
