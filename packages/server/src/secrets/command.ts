import { execFile } from "node:child_process";
import { DaemonError } from "../daemon/errors.js";

export interface CommandResult {
  readonly status: number;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

/** A process the installer or the Keychain helper runs. Tests pass a fake. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  input?: Buffer,
) => Promise<CommandResult>;

/**
 * Run a command. A non-zero exit is a result, not an exception, so the
 * caller's error text can drop the argument list. Spawn failures throw
 * without the arguments: they can contain a Keychain sealing key.
 */
export function runCommand(command: string, args: readonly string[], input?: Buffer): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      [...args],
      { encoding: "buffer", maxBuffer: 1_048_576, windowsHide: true },
      (error, stdout, stderr) => {
        const out = asBuffer(stdout);
        const err = asBuffer(stderr);
        if (error === null) {
          resolve({ status: 0, stdout: out, stderr: err });
          return;
        }
        const status = exitStatus(error);
        if (status !== undefined) {
          resolve({ status, stdout: out, stderr: err });
          return;
        }
        reject(new DaemonError("unavailable", `${command} could not be started`, { cause: error }));
      },
    );
    const stdin = child.stdin;
    if (stdin !== null) {
      stdin.on("error", () => {
        // execFile reports a failed write. The arguments stay out of that error.
        return;
      });
      if (input === undefined) stdin.end();
      else stdin.end(input);
    }
  });
}

/** Drop known secret byte strings and clamp a tool's own error text. */
export function redact(text: string, secrets: readonly Buffer[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    for (const form of [secret.toString("base64"), secret.toString("hex")]) {
      if (form.length > 0) out = out.split(form).join("[redacted]");
    }
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 300);
}

function asBuffer(value: string | Buffer | undefined): Buffer {
  if (value === undefined) return Buffer.alloc(0);
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

function exitStatus(error: Error): number | undefined {
  if (!("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "number" ? code : undefined;
}
