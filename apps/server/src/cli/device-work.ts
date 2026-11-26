import { DEVICE_FIND_MAX, DEVICE_READ_MAX_BYTES, DEVICE_WAIT_MAX_SECONDS } from "@chaeyn/maru-protocol";
import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";
import { deviceIdFor } from "./device-ref.js";

export type DeviceWorkArgs =
  | { readonly action: "find"; readonly device: string; readonly glob: string; readonly limit?: number; readonly waitSeconds?: number }
  | { readonly action: "read"; readonly device: string; readonly path: string; readonly maxBytes?: number; readonly waitSeconds?: number };

const FIND_USAGE = "usage: maru device find <device> <glob> [--limit <count>] [--wait <seconds>]";
const READ_USAGE = "usage: maru device read <device> <path> [--max-bytes <count>] [--wait <seconds>]";

export const DEVICE_WORK_USAGE = `  device find <device> <glob> [--limit <count>] [--wait <seconds>]
                                       list files on a device (~ is its home folder, ** is any depth)
  device read <device> <path> [--max-bytes <count>] [--wait <seconds>]
                                       print a text file from a device, with secrets redacted
`;

/** The answer may take as long as the walk, so the CLI waits that long plus a margin. */
const WAIT_MARGIN_MS = 30_000;
const FIND_WAIT_MS = 45_000;

export function isDeviceWorkAction(action: string | undefined): action is DeviceWorkArgs["action"] {
  return action === "find" || action === "read";
}

export function parseDeviceWorkArgs(action: DeviceWorkArgs["action"], rest: readonly string[]): DeviceWorkArgs {
  if (action === "find") {
    const { positionals, flags } = split(rest, ["--limit", "--wait"], FIND_USAGE);
    const [device, glob, ...extra] = positionals;
    if (device === undefined || glob === undefined || extra.length > 0) throw new UsageError(FIND_USAGE);
    const limit = count(flags.get("--limit"), DEVICE_FIND_MAX, FIND_USAGE);
    return { action, device, glob, ...(limit === undefined ? {} : { limit }), ...waitOf(flags, FIND_USAGE) };
  }
  const { positionals, flags } = split(rest, ["--max-bytes", "--wait"], READ_USAGE);
  const [device, path, ...extra] = positionals;
  if (device === undefined || path === undefined || extra.length > 0) throw new UsageError(READ_USAGE);
  const maxBytes = count(flags.get("--max-bytes"), DEVICE_READ_MAX_BYTES, READ_USAGE);
  return { action, device, path, ...(maxBytes === undefined ? {} : { maxBytes }), ...waitOf(flags, READ_USAGE) };
}

function waitOf(flags: Map<string, string>, usage: string): { readonly waitSeconds?: number } {
  const waitSeconds = count(flags.get("--wait"), DEVICE_WAIT_MAX_SECONDS, usage);
  return waitSeconds === undefined ? {} : { waitSeconds };
}

function split(
  tokens: readonly string[],
  names: readonly string[],
  usage: string,
): { readonly positionals: string[]; readonly flags: Map<string, string> } {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const value = tokens[index + 1];
    if (!names.includes(token) || value === undefined || value.length === 0 || flags.has(token)) throw new UsageError(usage);
    flags.set(token, value);
    index += 1;
  }
  return { positionals, flags };
}

function count(value: string | undefined, max: number, usage: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) throw new UsageError(`${usage}\nthe number must be 1 to ${String(max)}`);
  return parsed;
}

export async function runDeviceWork(args: DeviceWorkArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const device = await deviceIdFor(socketPath, env, args.device);
  const waited = args.waitSeconds === undefined ? {} : { waitSeconds: args.waitSeconds };
  const waitMs = (args.waitSeconds ?? 0) * 1000;
  if (args.action === "find") {
    const found = await callMethod(
      socketPath,
      "device.find",
      { device, glob: args.glob, ...(args.limit === undefined ? {} : { limit: args.limit }), ...waited },
      FIND_WAIT_MS + waitMs,
      env,
    );
    if (found.paths.length === 0) return found.truncated ? "no files found before the search stopped\n" : "no files\n";
    return `${found.paths.join("\n")}\n${found.truncated ? "(more files match; narrow the glob)\n" : ""}`;
  }
  const read = await callMethod(
    socketPath,
    "device.read",
    { device, path: args.path, ...(args.maxBytes === undefined ? {} : { maxBytes: args.maxBytes }), ...waited },
    WAIT_MARGIN_MS + waitMs,
    env,
  );
  const body = read.text.endsWith("\n") || read.text.length === 0 ? read.text : `${read.text}\n`;
  return read.truncated ? `${body}(the file has ${String(read.bytes)} bytes; this is its start)\n` : body;
}
