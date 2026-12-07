import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../cli/client.js";
import { startDaemon, type RunningDaemon } from "../daemon/serve.js";
import { removeTempHomes, tempHome } from "../daemon/temp-home.test-util.js";
import { migrate, openDatabase } from "../db/database.js";
import { tempDatabaseFile } from "../db/temp-database.test-util.js";
import { dispatch, type Caller, type Services } from "../protocol/dispatch.js";
import { newKey, pairOver, TestClient } from "../protocol/test-client.test-util.js";
import { systemPath } from "../test/system-path.test-util.js";
import type { SttEngine } from "./registry.js";
import { createVoice } from "./sessions.js";
import { SHERPA_TTS_ENV, SUPERTONIC_DIR_ENV } from "./supertonic.js";
import { writeSherpaStub, writeSupertonicModel } from "./voice-stubs.test-util.js";
import { WHISPER_CLI_ENV, WHISPER_MODEL_ENV } from "./whisper-cpp.js";

const VOICE_METHODS = [
  "voice.status",
  "voice.stt.open",
  "voice.stt.push",
  "voice.stt.close",
  "voice.stt.cancel",
  "voice.tts.open",
  "voice.tts.read",
  "voice.tts.cancel",
  "voice.gpu.set",
] as const;

const running: RunningDaemon[] = [];
const clients: TestClient[] = [];
const databases: DatabaseSync[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const daemon of running.splice(0)) await daemon.close();
  for (const db of databases.splice(0)) db.close();
  removeTempHomes();
});

interface World {
  readonly daemon: RunningDaemon;
  readonly bin: string;
}

async function serve(): Promise<World> {
  const { home, dataDir } = tempHome();
  const bin = join(home, "bin");
  mkdirSync(bin);
  const cli = join(bin, "whisper-cli");
  writeFileSync(
    cli,
    [
      "#!/bin/sh",
      'here=$(dirname "$0")',
      'if [ -f "$here/hold" ]; then echo $$ > "$here/pid"; exec sleep 30; fi',
      "bytes=$(wc -c | tr -d ' ')",
      "printf ' Heard %s bytes.\\n' \"$bytes\"",
      "",
    ].join("\n"),
  );
  chmodSync(cli, 0o755);
  const model = join(home, "model.bin");
  writeFileSync(model, "model");
  const sherpa = writeSherpaStub(bin);
  const supertonicDir = join(home, "supertonic");
  writeSupertonicModel(supertonicDir);
  const daemon = await startDaemon({
    dataDir,
    home,
    port: 0,
    platform: "linux",
    env: {},
    runEnv: {
      HOME: home,
      PATH: systemPath(),
      [WHISPER_CLI_ENV]: cli,
      [WHISPER_MODEL_ENV]: model,
      [SHERPA_TTS_ENV]: sherpa,
      [SUPERTONIC_DIR_ENV]: supertonicDir,
    },
    stderr: () => undefined,
  });
  running.push(daemon);
  return { daemon, bin };
}

async function connectApp(daemon: RunningDaemon): Promise<TestClient> {
  const issued = await callMethod(daemon.socketPath, "device.add", { name: "test-box", kind: "client", key: randomUUID() });
  if (issued.kind === "ssh") throw new Error("expected a pairing code");
  const key = newKey();
  const paired = await pairOver(daemon.port, issued.code, key);
  const { device } = (await paired.json()) as { device: string };
  const client = await TestClient.connect(daemon.port);
  clients.push(client);
  expect((await client.hello(device, key, null)).ok).toBe(true);
  return client;
}

async function opened(client: TestClient): Promise<string> {
  const frame = await client.call("voice.stt.open", { language: null });
  if (!frame.ok) throw new Error(frame.error.message);
  return (frame.result as { session: string }).session;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("voice input on Maru Server", () => {
  it("lists the voice methods and transcribes an utterance from a paired app", async () => {
    const { daemon } = await serve();
    const answer = await callMethod(daemon.socketPath, "app.version", { version: "0.1.0", minServer: "0.1.0" });
    expect(answer.features).toEqual(expect.arrayContaining([...VOICE_METHODS]));

    const app = await connectApp(daemon);
    expect(await app.call("voice.status", {})).toMatchObject({
      ok: true,
      result: {
        stt: [
          { engine: "vllm", backend: "gpu-server", remote: true, ready: false, reason: "not_chosen" },
          { engine: "whisper-cpp", backend: "local", remote: false, ready: true, reason: null },
        ],
        tts: [{ engine: "supertonic", backend: "local", remote: false, ready: true, reason: null }],
        gpuServer: null,
      },
    });
    const session = await opened(app);
    const audio = Buffer.alloc(32_000).toString("base64");
    expect(await app.call("voice.stt.push", { session, audio })).toMatchObject({ ok: true, result: {} });
    expect(await app.call("voice.stt.push", { session, audio })).toMatchObject({ ok: true, result: {} });
    expect(await app.call("voice.stt.close", { session })).toMatchObject({
      ok: true,
      result: { text: `Heard ${String(44 + 64_000)} bytes.`, engine: "whisper-cpp" },
    });
  });

  it("keeps a session to the connection that opened it", async () => {
    const { daemon } = await serve();
    const app = await connectApp(daemon);
    const other = await connectApp(daemon);
    const session = await opened(app);
    expect(await other.call("voice.stt.push", { session, audio: "AAA=" })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await other.call("voice.stt.close", { session })).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await app.call("voice.stt.cancel", { session })).toMatchObject({ ok: true, result: {} });
    expect(await app.call("voice.stt.close", { session })).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("stops whisper-cli when the app's connection ends during a transcription", async () => {
    const { daemon, bin } = await serve();
    writeFileSync(join(bin, "hold"), "");
    const app = await connectApp(daemon);
    const session = await opened(app);
    await app.call("voice.stt.push", { session, audio: "AAA=" });
    void app.call("voice.stt.close", { session });
    await expect.poll(() => existsSync(join(bin, "pid")), { timeout: 10_000 }).toBe(true);
    const pid = Number(readFileSync(join(bin, "pid"), "utf8").trim());
    expect(alive(pid)).toBe(true);
    app.cut();
    await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false);
  });
});

interface FakeGpu {
  readonly url: string;
  readonly requests: { readonly path: string; readonly type: string; readonly body: string }[];
  close(): Promise<void>;
}

async function fakeGpu(): Promise<FakeGpu> {
  const requests: { path: string; type: string; body: string }[] = [];
  const server = createHttpServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const body = Buffer.concat(parts).toString("latin1");
      requests.push({ path: request.url ?? "", type: request.headers["content-type"] ?? "", body });
      response.setHeader("content-type", "application/json");
      if (request.url === "/v1/models") response.end(JSON.stringify({ data: [{ id: "Qwen/Qwen3-ASR-1.7B" }] }));
      else if (request.url === "/v1/audio/transcriptions") response.end(JSON.stringify({ text: " From the GPU server." }));
      else response.writeHead(404).end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}/`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

describe("replies read aloud on Maru Server", () => {
  it("reads a reply aloud sentence by sentence through sherpa-onnx", async () => {
    const { daemon, bin } = await serve();
    const app = await connectApp(daemon);
    const opened = await app.call("voice.tts.open", { text: "Hello there.\n\n```sh\nrm -rf /\n```\n안녕하세요." });
    if (!opened.ok) throw new Error(opened.error.message);
    const { session } = opened.result as { session: string };
    const first = await app.call("voice.tts.read", { session });
    expect(first).toMatchObject({ ok: true, result: { rate: 44_100, done: false } });
    const second = await app.call("voice.tts.read", { session });
    expect(second).toMatchObject({ ok: true, result: { rate: 44_100, done: true } });
    const audio = (frame: typeof first): number => (frame.ok ? Buffer.from((frame.result as { audio: string }).audio, "base64").byteLength : -1);
    expect([audio(first), audio(second)]).toEqual(["Hello there.".length * 2, "안녕하세요.".length * 2]);
    const sentences = readFileSync(join(bin, "calls"), "utf8")
      .trim()
      .split("\n")
      .map((line) => (JSON.parse(line) as string[]).at(-1));
    expect(sentences).toEqual(["Hello there.", "안녕하세요."]);
  });

  it("refuses a reply with nothing to read aloud", async () => {
    const { daemon } = await serve();
    const app = await connectApp(daemon);
    expect(await app.call("voice.tts.open", { text: "```\nnpm test\n```" })).toMatchObject({
      ok: false,
      error: { code: "invalid_params" },
    });
  });
});

describe("a GPU server for voice input", () => {
  it("sends audio to the GPU server only after its address is saved, and falls back when it is down", async () => {
    const gpu = await fakeGpu();
    try {
      const { daemon } = await serve();
      const app = await connectApp(daemon);
      const transcribe = async (): Promise<unknown> => {
        const session = await opened(app);
        await app.call("voice.stt.push", { session, audio: Buffer.alloc(3_200).toString("base64") });
        return app.call("voice.stt.close", { session });
      };
      expect(await transcribe()).toMatchObject({ ok: true, result: { engine: "whisper-cpp" } });
      expect(gpu.requests).toEqual([]);

      expect(await app.call("voice.gpu.set", { url: gpu.url })).toMatchObject({
        ok: true,
        result: {
          stt: [{ engine: "vllm", backend: "gpu-server", remote: true, ready: true, reason: null }, { engine: "whisper-cpp" }],
          gpuServer: gpu.url,
        },
      });
      expect(await transcribe()).toMatchObject({ ok: true, result: { text: "From the GPU server.", engine: "vllm" } });
      const upload = gpu.requests.find((request) => request.path === "/v1/audio/transcriptions");
      expect(upload?.type).toMatch(/^multipart\/form-data; boundary=/);
      expect(upload?.body).toContain('name="model"\r\n\r\nQwen/Qwen3-ASR-1.7B');
      expect(upload?.body).toContain('name="temperature"\r\n\r\n0');
      expect(upload?.body).toContain('filename="speech.wav"');
      expect(upload?.body).toContain("RIFF");

      await gpu.close();
      expect(await transcribe()).toMatchObject({ ok: true, result: { engine: "whisper-cpp" } });

      const seen = gpu.requests.length;
      expect(await app.call("voice.gpu.set", { url: null })).toMatchObject({
        ok: true,
        result: { stt: [{ engine: "vllm", ready: false, reason: "not_chosen" }, { engine: "whisper-cpp" }], gpuServer: null },
      });
      expect(await transcribe()).toMatchObject({ ok: true, result: { engine: "whisper-cpp" } });
      expect(gpu.requests).toHaveLength(seen);
    } finally {
      await gpu.close();
    }
  });
});

describe("voice callers", () => {
  function services(engine: SttEngine): Services {
    const db = openDatabase(tempDatabaseFile());
    databases.push(db);
    migrate(db);
    return { db, move: { assertAllows: () => undefined }, voice: createVoice({ stt: [engine] }) } as unknown as Services;
  }

  it("refuses a bot and the local CLI", async () => {
    let checks = 0;
    const engine: SttEngine = {
      id: "whisper-cpp",
      backend: "local",
      remote: false,
      check: () => {
        checks += 1;
        return Promise.resolve({ ready: true });
      },
      stream: () => {
        throw new Error("no audio expected");
      },
    };
    const live = services(engine);
    const bot: Caller = { kind: "bot", botId: "bot-1", conversationId: "c", turnId: "t", orchestrator: true };
    const params = {
      "voice.status": {},
      "voice.stt.open": { language: null },
      "voice.stt.push": { session: "stt-1", audio: "AAA=" },
      "voice.stt.close": { session: "stt-1" },
      "voice.stt.cancel": { session: "stt-1" },
      "voice.tts.open": { text: "Hello." },
      "voice.tts.read": { session: "tts-1" },
      "voice.tts.cancel": { session: "tts-1" },
      "voice.gpu.set": { url: "http://gpu-box:8000" },
    } as const;
    for (const caller of [bot, { kind: "local" } as const]) {
      for (const method of VOICE_METHODS) {
        const frame = await dispatch(live, caller, { id: 1, method, params: params[method] } as Parameters<typeof dispatch>[2]);
        expect(frame, `${caller.kind} ${method}`).toMatchObject({ ok: false, error: { code: "forbidden" } });
      }
    }
    expect(checks).toBe(0);
  });
});
