/** One server-sent event: the `event:` name, if any, and the joined `data:` lines. */
export type SseFrame = { readonly event: string | undefined; readonly data: string };

/**
 * Incremental parser for `text/event-stream` (WHATWG HTML §9.2). Comment lines
 * (`: keep-alive`) and `id:` / `retry:` fields are dropped; a frame with no
 * `data:` line is not emitted.
 */
export class SseParser {
  #buffer = "";
  #event: string | undefined;
  #data: string[] = [];

  push(chunk: string): SseFrame[] {
    this.#buffer += chunk;
    const frames: SseFrame[] = [];
    let newline = this.#buffer.search(/\r\n|\r|\n/);
    while (newline !== -1) {
      const line = this.#buffer.slice(0, newline);
      const width = this.#buffer.startsWith("\r\n", newline) ? 2 : 1;
      // A lone \r at the end of a chunk may be the first half of \r\n.
      if (width === 1 && this.#buffer[newline] === "\r" && newline === this.#buffer.length - 1) break;
      this.#buffer = this.#buffer.slice(newline + width);
      const frame = this.#line(line);
      if (frame) frames.push(frame);
      newline = this.#buffer.search(/\r\n|\r|\n/);
    }
    return frames;
  }

  end(): SseFrame[] {
    const frames = this.#buffer ? this.push("\n") : [];
    const last = this.#line("");
    return last ? [...frames, last] : frames;
  }

  #line(line: string): SseFrame | undefined {
    if (line === "") {
      const frame = this.#data.length > 0 ? { event: this.#event, data: this.#data.join("\n") } : undefined;
      this.#event = undefined;
      this.#data = [];
      return frame;
    }
    if (line.startsWith(":")) return undefined;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.#event = value;
    else if (field === "data") this.#data.push(value);
    return undefined;
  }
}

export function parseSse(text: string): SseFrame[] {
  const parser = new SseParser();
  return [...parser.push(text), ...parser.end()];
}

export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseFrame> {
  const parser = new SseParser();
  const decoder = new TextDecoder();
  for await (const chunk of body) yield* parser.push(decoder.decode(chunk, { stream: true }));
  yield* parser.push(decoder.decode());
  yield* parser.end();
}
