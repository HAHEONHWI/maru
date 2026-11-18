import { homedir } from "node:os";
import { fetchStatus, formatStatus } from "./client.js";
import { DEVICE_USAGE, parseDeviceArgs, runDevice, type DeviceArgs } from "./device.js";
import { doctorExitCode, formatDoctor, runDoctor } from "./doctor.js";
import { DaemonError, UsageError } from "../daemon/errors.js";
import { dataPaths, resolveDataDir } from "../daemon/paths.js";
import { startDaemon } from "../daemon/serve.js";

/**
 * Commands this binary ships. `serve` is the daemon. Every other command is a
 * client of its Unix socket and does not open the database.
 */
export const COMMANDS = {
  serve: "daemon",
  status: "client",
  doctor: "client",
  device: "client",
} as const;

export const USAGE = `usage: maru <command>

commands:
  serve [--port <n>] [--host <addr>]   start the daemon
  status                               print daemon status
  doctor                               check the local daemon
${DEVICE_USAGE}
The data directory is ~/.maru, or MARU_HOME when that is set.
The daemon listens on loopback only: 127.0.0.1, or ::1.
maru serve --join is not available yet.
`;

export interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly home?: string;
  readonly signal?: AbortSignal;
  readonly stderr?: (line: string) => void;
}

type ServeArgs = {
  readonly command: "serve";
  readonly port?: number;
  readonly host?: string;
  readonly join?: string;
};

type Parsed =
  | { readonly command: "help" }
  | ServeArgs
  | { readonly command: "status" }
  | { readonly command: "doctor" }
  | { readonly command: "device"; readonly device: DeviceArgs };

export function parseArgs(argv: readonly string[]): Parsed {
  const command = argv[0];
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    if (argv.length > 1) throw new UsageError("unexpected argument");
    return { command: "help" };
  }
  if (!isCommand(command)) throw new UsageError(`unknown command ${command}`);
  if (command === "device") return { command, device: parseDeviceArgs(argv.slice(1)) };
  if (COMMANDS[command] === "client") {
    if (argv.length > 1) throw new UsageError(`${command} takes no arguments`);
    if (command === "status" || command === "doctor") return { command };
  }
  return parseServe(argv.slice(1));
}

function isCommand(command: string): command is keyof typeof COMMANDS {
  return Object.hasOwn(COMMANDS, command);
}

export async function run(argv: readonly string[], options: RunOptions = {}): Promise<CliResult> {
  try {
    const parsed = parseArgs(argv);
    if (parsed.command === "help") return { exitCode: 0, stdout: USAGE, stderr: "" };
    const env = options.env ?? process.env;
    const home = options.home ?? homedir();
    const dataDir = resolveDataDir(env, home);
    if (parsed.command === "status") return await statusCommand(dataDir);
    if (parsed.command === "doctor") return await doctorCommand(dataDir);
    if (parsed.command === "device") {
      return { exitCode: 0, stdout: await runDevice(parsed.device, dataPaths(dataDir).socketPath), stderr: "" };
    }
    return await serveCommand(parsed, dataDir, home, options);
  } catch (error) {
    if (error instanceof UsageError) {
      return { exitCode: 2, stdout: "", stderr: `maru: ${error.message}\n${USAGE}` };
    }
    const message = error instanceof Error ? error.message : "unknown error";
    return { exitCode: 1, stdout: "", stderr: `maru: ${message}\n` };
  }
}

async function statusCommand(dataDir: string): Promise<CliResult> {
  const status = await fetchStatus(dataPaths(dataDir).socketPath);
  return { exitCode: 0, stdout: formatStatus(status), stderr: "" };
}

async function doctorCommand(dataDir: string): Promise<CliResult> {
  const checks = await runDoctor(dataDir);
  return { exitCode: doctorExitCode(checks), stdout: formatDoctor(checks), stderr: "" };
}

async function serveCommand(
  parsed: ServeArgs,
  dataDir: string,
  home: string,
  options: RunOptions,
): Promise<CliResult> {
  const running = await startDaemon({
    dataDir,
    home,
    ...(parsed.host === undefined ? {} : { host: parsed.host }),
    ...(parsed.port === undefined ? {} : { port: parsed.port }),
    ...(parsed.join === undefined ? {} : { join: parsed.join }),
    ...(options.stderr === undefined ? {} : { stderr: options.stderr }),
  });
  try {
    await untilAbort(options.signal);
  } finally {
    await running.close();
  }
  return { exitCode: 0, stdout: "", stderr: "" };
}

function parseServe(argv: readonly string[]): ServeArgs {
  let port: number | undefined;
  let host: string | undefined;
  let join: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) break;
    if (token === "--port" || token.startsWith("--port=")) {
      const read = readOption(argv, index, "--port");
      port = parsePort(read.value);
      index = read.index;
      continue;
    }
    if (token === "--host" || token.startsWith("--host=")) {
      const read = readOption(argv, index, "--host");
      host = read.value;
      index = read.index;
      continue;
    }
    if (token === "--join" || token.startsWith("--join=")) {
      const read = readOption(argv, index, "--join");
      join = read.value;
      index = read.index;
      continue;
    }
    if (token.startsWith("-")) throw new UsageError(`unknown option ${token}`);
    throw new UsageError(`unexpected argument ${token}`);
  }
  const serve: { command: "serve"; port?: number; host?: string; join?: string } = { command: "serve" };
  if (port !== undefined) serve.port = port;
  if (host !== undefined) serve.host = host;
  if (join !== undefined) serve.join = join;
  return serve;
}

function readOption(argv: readonly string[], index: number, flag: string): { readonly value: string; readonly index: number } {
  const token = argv[index];
  if (token === undefined) throw new UsageError(`missing value for ${flag}`);
  const prefix = `${flag}=`;
  if (token.startsWith(prefix)) {
    const value = token.slice(prefix.length);
    if (value.length === 0) throw new UsageError(`missing value for ${flag}`);
    return { value, index };
  }
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("-")) throw new UsageError(`missing value for ${flag}`);
  return { value: next, index: index + 1 };
}

function parsePort(value: string): number {
  if (!/^[0-9]+$/.test(value)) throw new UsageError("port must be an integer from 1 to 65535");
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new UsageError("port must be an integer from 1 to 65535");
  }
  return port;
}

function untilAbort(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    throw new DaemonError("internal", "maru serve needs a stop signal");
  }
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      resolve();
    }, { once: true });
  });
}
