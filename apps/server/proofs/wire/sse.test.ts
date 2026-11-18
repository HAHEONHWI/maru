import { describe, expect, it } from "vitest";
import { parseSse, readSse, SseParser } from "./sse.ts";

const stream = [
  ": OPENROUTER PROCESSING",
  "",
  "event: message_start",
  'data: {"a":1}',
  "",
  "data: line one",
  "data: line two",
  "id: 7",
  "",
  "data:no-space",
  "",
  "data: [DONE]",
  "",
].join("\r\n");

const expected = [
  { event: "message_start", data: '{"a":1}' },
  { event: undefined, data: "line one\nline two" },
  { event: undefined, data: "no-space" },
  { event: undefined, data: "[DONE]" },
];

describe("SseParser", () => {
  it("parses events, multi-line data, and CRLF, and drops comments and ids", () => {
    expect(parseSse(stream)).toEqual(expected);
  });

  it("gives the same frames wherever the network splits the bytes", () => {
    for (let cut = 1; cut < stream.length; cut += 1) {
      const parser = new SseParser();
      const frames = [...parser.push(stream.slice(0, cut)), ...parser.push(stream.slice(cut)), ...parser.end()];
      expect(frames, `split at ${String(cut)}`).toEqual(expected);
    }
  });

  it("emits a last frame that has no trailing blank line", () => {
    expect(parseSse("data: tail")).toEqual([{ event: undefined, data: "tail" }]);
  });

  it("reads a byte stream with a multi-byte character split across chunks", async () => {
    const bytes = new TextEncoder().encode("data: 날씨\n\n");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 8));
        controller.enqueue(bytes.slice(8));
        controller.close();
      },
    });
    const frames = [];
    for await (const frame of readSse(body)) frames.push(frame);
    expect(frames).toEqual([{ event: undefined, data: "날씨" }]);
  });
});
