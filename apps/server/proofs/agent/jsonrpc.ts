/**
 * Newline-delimited JSON-RPC 2.0 over a pair of streams. ACP and MCP over stdio
 * both use this framing, so the ACP client, the stub MCP server, and the fake
 * agent in the tests share it.
 */
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Params = { [key: string]: Json };

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export type Handlers = {
  request?: (method: string, params: unknown) => Promise<unknown>;
  notify?: (method: string, params: unknown) => void;
};

type Pending = { resolve: (value: unknown) => void; reject: (error: unknown) => void };

export function field(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export class Peer {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private closedWith: Error | undefined;
  private readonly output: Writable;

  constructor(input: Readable, output: Writable, handlers: Handlers = {}) {
    this.output = output;
    const lines = createInterface({ input });
    lines.on("line", (line) => {
      if (line.trim() === "") return;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      this.receive(message, handlers);
    });
    lines.on("close", () => {
      this.fail(new Error("the other side closed the stream"));
    });
  }

  request(method: string, params: Params = {}): Promise<unknown> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Params = {}): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  fail(error: Error): void {
    this.closedWith ??= error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private write(message: Json): void {
    if (!this.output.writable) return;
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  private receive(message: unknown, handlers: Handlers): void {
    const id = field(message, "id");
    const method = text(field(message, "method"));
    if (method !== undefined) {
      const params = field(message, "params");
      if (id === undefined) {
        handlers.notify?.(method, params);
        return;
      }
      const answer = handlers.request?.(method, params) ?? Promise.reject(new RpcError(-32601, `no handler for ${method}`));
      answer.then(
        (result) => {
          this.write({ jsonrpc: "2.0", id: id as Json, result: (result ?? null) as Json });
        },
        (error: unknown) => {
          const code = error instanceof RpcError ? error.code : -32603;
          const messageText = error instanceof Error ? error.message : String(error);
          this.write({ jsonrpc: "2.0", id: id as Json, error: { code, message: messageText } });
        },
      );
      return;
    }
    if (typeof id !== "number") return;
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    const error = field(message, "error");
    if (error === undefined) pending.resolve(field(message, "result"));
    else {
      const code = field(error, "code");
      pending.reject(
        new RpcError(typeof code === "number" ? code : -32603, text(field(error, "message")) ?? "error", field(error, "data")),
      );
    }
  }
}
