import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { DaemonError } from "../daemon/errors.js";

/** One line, without a trailing newline. A second line is refused. */
export function passphraseFromText(text: string): string {
  let line = text;
  if (line.endsWith("\n")) line = line.slice(0, -1);
  if (line.endsWith("\r")) line = line.slice(0, -1);
  if (line.includes("\n") || line.includes("\r")) {
    throw new DaemonError("invalid-params", "a passphrase is one line");
  }
  return line;
}

/**
 * Read a passphrase from a terminal with echo off.
 * A pipe uses {@link passphraseFromText} instead, so tests never touch the terminal.
 */
export async function promptPassphrase(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    throw new DaemonError("invalid-params", "a passphrase needs a terminal, or a single line on stdin");
  }
  process.stdout.write(prompt);
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const lines = createInterface({ input: stdin, output: sink, terminal: true });
  try {
    const answer = await new Promise<string>((resolve) => {
      lines.question("", (value) => {
        resolve(value);
      });
    });
    process.stdout.write("\n");
    return answer;
  } finally {
    lines.close();
  }
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(textChunk(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function textChunk(chunk: unknown): Buffer {
  if (typeof chunk === "string") return Buffer.from(chunk);
  if (chunk instanceof Uint8Array) return Buffer.from(chunk.subarray(0));
  throw new DaemonError("invalid-params", "a passphrase needs a terminal, or a single line on stdin");
}
