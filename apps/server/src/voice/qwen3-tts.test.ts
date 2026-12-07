import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { QWEN_TTS_MODEL_ENV, QWEN_TTS_VOICE_ENV, qwen3Tts, qwenTtsLanguage } from "./qwen3-tts.js";
import { replay, type SttChunk, type TtsChunk } from "./registry.js";
import { vllmStt } from "./vllm.js";
import { wavHeader } from "./wav.js";

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function startServer(
  handle: (
    request: import("node:http").IncomingMessage,
    body: Buffer,
    response: import("node:http").ServerResponse,
  ) => void,
): Promise<string> {
  const server = createHttpServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      handle(request, Buffer.concat(parts), response);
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
  return `http://127.0.0.1:${String(port)}`;
}

describe("Qwen3-TTS GPU server engine", () => {
  it("reports ready for a TTS model, no_model for an ASR-only server, and unreachable when down", async () => {
    let models = [{ id: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice" }];
    const url = await startServer((request, _body, response) => {
      if (request.url === "/v1/models") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: models }));
        return;
      }
      response.writeHead(404).end();
    });
    const tts = qwen3Tts({ address: () => url });
    await expect(tts.check()).resolves.toEqual({ ready: true });

    models = [{ id: "Qwen/Qwen3-ASR-1.7B" }];
    await expect(tts.check()).resolves.toEqual({ ready: false, reason: "no_model" });

    models = [{ id: "Qwen/Qwen3-ASR-1.7B" }, { id: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice" }];
    await expect(tts.check()).resolves.toEqual({ ready: true });

    const offline = qwen3Tts({ address: () => "http://127.0.0.1:1", checkTimeoutMs: 500 });
    await expect(offline.check()).resolves.toEqual({ ready: false, reason: "unreachable" });
  });

  it("synthesizes sentences over /v1/audio/speech with WAV and PCM responses and language detection", async () => {
    expect(qwenTtsLanguage("안녕하세요.")).toBe("Korean");
    expect(qwenTtsLanguage("こんにちは")).toBe("Japanese");
    expect(qwenTtsLanguage("Hello there.")).toBe("English");

    const requests: { auth: string | undefined; body: Record<string, unknown> }[] = [];
    const url = await startServer((request, body, response) => {
      if (request.url === "/v1/models") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: [{ id: "Qwen/Qwen3-ASR-1.7B" }, { id: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice" }] }));
        return;
      }
      if (request.url === "/v1/audio/speech") {
        const parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
        requests.push({ auth: request.headers.authorization, body: parsed });
        if (requests.length === 1) {
          response.setHeader("content-type", "audio/wav");
          response.end(Buffer.concat([wavHeader(4, 24_000), Buffer.from([1, 2, 3, 4])]));
        } else {
          response.setHeader("content-type", "audio/pcm");
          response.end(Buffer.from([5, 6, 7, 8]));
        }
        return;
      }
      response.writeHead(404).end();
    });

    const tts = qwen3Tts({
      address: () => url,
      env: { [QWEN_TTS_VOICE_ENV]: "sohee" },
    });
    const chunks: TtsChunk[] = [];
    for await (const chunk of tts.stream(replay(["안녕하세요.", "Hello."]), { signal: new AbortController().signal })) {
      chunks.push(chunk);
    }
    expect(chunks.map((chunk) => ({ bytes: [...chunk.audio], rate: chunk.rate }))).toEqual([
      { bytes: [1, 2, 3, 4], rate: 24_000 },
      { bytes: [5, 6, 7, 8], rate: 24_000 },
    ]);
    expect(requests).toEqual([
      {
        auth: undefined,
        body: {
          model: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
          input: "안녕하세요.",
          voice: "sohee",
          language: "Korean",
          response_format: "wav",
        },
      },
      {
        auth: undefined,
        body: {
          model: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
          input: "Hello.",
          voice: "sohee",
          language: "English",
          response_format: "wav",
        },
      },
    ]);
  });

  it("supports an explicit model override via MARU_VOICE_QWEN_TTS_MODEL and fails on HTTP error", async () => {
    let requestedModel = "";
    const url = await startServer((request, body, response) => {
      if (request.url === "/v1/models") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: [] }));
        return;
      }
      if (request.url === "/v1/audio/speech") {
        requestedModel = (JSON.parse(body.toString("utf8")) as { model: string }).model;
        response.writeHead(503).end("busy");
        return;
      }
      response.writeHead(404).end();
    });
    const tts = qwen3Tts({ address: () => url, env: { [QWEN_TTS_MODEL_ENV]: "custom-qwen-tts" } });
    await expect(tts.check()).resolves.toEqual({ ready: true });
    await expect(
      (async () => {
        for await (const _ of tts.stream(replay(["Hello."]), { signal: new AbortController().signal })) break;
      })(),
    ).rejects.toThrow("the GPU server answered 503");
    expect(requestedModel).toBe("custom-qwen-tts");
  });
});

describe("vLLM STT model selection and SSE streaming", () => {
  it("picks the ASR model over a TTS model and parses text/event-stream partial deltas", async () => {
    let seenBody = "";
    const url = await startServer((request, body, response) => {
      if (request.url === "/v1/models") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: [{ id: "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice" }, { id: "Qwen/Qwen3-ASR-1.7B" }] }));
        return;
      }
      if (request.url === "/v1/audio/transcriptions") {
        seenBody = body.toString("latin1");
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write('data: {"type":"transcript.text.delta","delta":"Hello"}\n\n');
        response.write('data: {"type":"transcript.text.delta","delta":" world"}\n\n');
        response.write('data: {"type":"transcript.text.done","text":"Hello world."}\n\n');
        response.end();
        return;
      }
      response.writeHead(404).end();
    });
    const stt = vllmStt({ address: () => url });
    const chunks: SttChunk[] = [];
    for await (const chunk of stt.stream(replay([Uint8Array.of(1, 0, 2, 0)]), {
      language: null,
      signal: new AbortController().signal,
    })) {
      chunks.push(chunk);
    }
    expect(seenBody).toContain("Qwen/Qwen3-ASR-1.7B");
    expect(chunks).toEqual([
      { text: "Hello", final: false },
      { text: "Hello world", final: false },
      { text: "Hello world.", final: true },
    ]);
  });
});
