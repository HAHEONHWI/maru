import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { replay, type SttChunk, type TtsChunk } from "./registry.js";
import { sonioxStt, sonioxTts } from "./soniox.js";
import { wavHeader } from "./wav.js";

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function fakeSonioxWs(
  onSession: (
    socket: import("ws").WebSocket,
    info: { readonly auth: string | undefined; readonly config: Record<string, unknown>; readonly audio: Buffer },
  ) => void,
): Promise<string> {
  const httpServer = createHttpServer();
  const wss = new WebSocketServer({ server: httpServer, maxPayload: 1_048_576, perMessageDeflate: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  closers.push(
    () =>
      new Promise((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => {
          httpServer.closeAllConnections();
          httpServer.close(() => {
            resolve();
          });
        });
      }),
  );
  wss.on("connection", (socket, request) => {
    let config: Record<string, unknown> | null = null;
    const audio: Buffer[] = [];
    socket.on("message", (data, isBinary) => {
      if (!isBinary) {
        const text = Buffer.isBuffer(data)
          ? data.toString("utf8")
          : Array.isArray(data)
            ? Buffer.concat(data).toString("utf8")
            : Buffer.from(data).toString("utf8");
        if (config === null) {
          config = JSON.parse(text) as Record<string, unknown>;
          return;
        }
        if (text === "") {
          onSession(socket, {
            auth: request.headers.authorization,
            config,
            audio: Buffer.concat(audio),
          });
        }
        return;
      }
      audio.push(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
    });
  });
  const { port } = httpServer.address() as AddressInfo;
  return `ws://127.0.0.1:${String(port)}`;
}

async function fakeSonioxHttp(
  handler: (request: { readonly auth: string | undefined; readonly body: Record<string, unknown> }) => {
    readonly status?: number;
    readonly body: Buffer;
  },
): Promise<{ readonly url: string; readonly seen: { readonly auth: string | undefined; readonly body: Record<string, unknown> }[] }> {
  const seen: { auth: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createHttpServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(parts).toString("utf8")) as Record<string, unknown>;
      const record = { auth: request.headers.authorization, body };
      seen.push(record);
      const reply = handler(record);
      response.writeHead(reply.status ?? 200);
      response.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}/tts`, seen };
}

describe("Soniox STT engine", () => {
  it("reports not_chosen without a key and ready with one", async () => {
    await expect(sonioxStt({ apiKey: () => Promise.resolve(null) }).check()).resolves.toEqual({ ready: false, reason: "not_chosen" });
    await expect(sonioxStt({ apiKey: () => Promise.resolve("test-soniox-key-0001") }).check()).resolves.toEqual({ ready: true });
  });

  it("streams PCM over WebSocket, emits partial and final chunks, and passes language hints", async () => {
    let captured: { auth: string | undefined; config: Record<string, unknown>; audio: Buffer } | undefined;
    const sttUrl = await fakeSonioxWs((socket, info) => {
      captured = info;
      socket.send(JSON.stringify({ tokens: [{ text: "안녕", is_final: false }] }));
      socket.send(JSON.stringify({ tokens: [{ text: "안녕하세요", is_final: true }], finished: true }));
    });
    const stt = sonioxStt({ apiKey: () => Promise.resolve("test-soniox-key-0001"), sttUrl });
    const chunks: SttChunk[] = [];
    for await (const chunk of stt.stream(replay([Uint8Array.of(1, 2), Uint8Array.of(3, 4)]), {
      language: "ko",
      signal: new AbortController().signal,
    })) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([
      { text: "안녕", final: false },
      { text: "안녕하세요", final: true },
    ]);
    expect(captured?.auth).toBe("Bearer test-soniox-key-0001");
    expect(captured?.config).toMatchObject({
      api_key: "test-soniox-key-0001",
      audio_format: "pcm_s16le",
      sample_rate: 16_000,
      num_channels: 1,
      language_hints: ["ko"],
    });
    expect([...(captured?.audio ?? [])]).toEqual([1, 2, 3, 4]);
  });

  it("sanitizes the API key from error messages and stops on abort", async () => {
    const secret = "test-soniox-secret-9999";
    const sttUrl = await fakeSonioxWs((socket) => {
      socket.send(JSON.stringify({ error_code: 401, error_message: `invalid key ${secret}` }));
    });
    const stt = sonioxStt({ apiKey: () => Promise.resolve(secret), sttUrl });
    const failed = await (async () => {
      for await (const _ of stt.stream(replay([Uint8Array.of(1, 2)]), { language: null, signal: new AbortController().signal })) {
        break;
      }
    })().catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toContain("••••");
    expect((failed as Error).message).not.toContain(secret);

    const heldUrl = await fakeSonioxWs(() => undefined);
    const held = sonioxStt({ apiKey: () => Promise.resolve(secret), sttUrl: heldUrl });
    const abort = new AbortController();
    setTimeout(() => {
      abort.abort();
    }, 50);
    await expect(
      (async () => {
        for await (const _ of held.stream(replay([Uint8Array.of(1, 2)]), { language: null, signal: abort.signal })) {
          break;
        }
      })(),
    ).rejects.toThrow("cancelled");
  });
});

describe("Soniox TTS engine", () => {
  it("reports not_chosen without a key and ready with one", async () => {
    await expect(sonioxTts({ apiKey: () => Promise.resolve(null) }).check()).resolves.toEqual({ ready: false, reason: "not_chosen" });
    await expect(sonioxTts({ apiKey: () => Promise.resolve("test-soniox-key-0001") }).check()).resolves.toEqual({ ready: true });
  });

  it("synthesizes sentences over HTTP and handles both raw PCM and WAV responses", async () => {
    const pcmPayload = Buffer.from([1, 2, 3, 4, 5, 6]);
    const wavPayload = Buffer.concat([wavHeader(4, 44_100), Buffer.from([7, 8, 9, 10])]);
    let count = 0;
    const server = await fakeSonioxHttp(() => ({ body: ++count === 1 ? pcmPayload : wavPayload }));
    const tts = sonioxTts({ apiKey: () => Promise.resolve("test-soniox-key-0001"), ttsUrl: server.url });
    const chunks: TtsChunk[] = [];
    for await (const chunk of tts.stream(replay(["안녕하세요.", "Hello there."]), {
      signal: new AbortController().signal,
    })) {
      chunks.push(chunk);
    }
    expect(chunks.map((chunk) => ({ bytes: [...chunk.audio], rate: chunk.rate }))).toEqual([
      { bytes: [1, 2, 3, 4, 5, 6], rate: 24_000 },
      { bytes: [7, 8, 9, 10], rate: 44_100 },
    ]);
    expect(server.seen).toEqual([
      {
        auth: "Bearer test-soniox-key-0001",
        body: {
          model: "tts-rt-v2",
          text: "안녕하세요.",
          voice: "Bryce",
          language: "ko",
          audio_format: "pcm_s16le",
          sample_rate: 24_000,
        },
      },
      {
        auth: "Bearer test-soniox-key-0001",
        body: {
          model: "tts-rt-v2",
          text: "Hello there.",
          voice: "Bryce",
          language: "en",
          audio_format: "pcm_s16le",
          sample_rate: 24_000,
        },
      },
    ]);
  });

  it("fails cleanly on HTTP errors without leaking the API key", async () => {
    const server = await fakeSonioxHttp(() => ({ status: 401, body: Buffer.from("unauthorized") }));
    const tts = sonioxTts({ apiKey: () => Promise.resolve("test-soniox-secret-9999"), ttsUrl: server.url });
    await expect(
      (async () => {
        for await (const _ of tts.stream(replay(["Hello."]), { signal: new AbortController().signal })) {
          break;
        }
      })(),
    ).rejects.toThrow("Soniox TTS answered 401");
  });
});
