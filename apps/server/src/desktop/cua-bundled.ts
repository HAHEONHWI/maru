import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDataDir } from "../daemon/paths.js";
import type { CommandResult, CommandRunner } from "./runner.js";

export const CUA_DRIVER_IDENTIFIER = "com.chaeyn.maru.cua-driver";
export const CUA_HOST_BUNDLE_ID = "com.chaeyn.maru.server";

const REQUIREMENT = [
  `identifier "${CUA_DRIVER_IDENTIFIER}"`,
  "anchor apple generic",
  "certificate 1[field.1.2.840.113635.100.6.2.6]",
  "certificate leaf[field.1.2.840.113635.100.6.1.13]",
].join(" and ");

const EMBEDDED_ENV = { CUA_DRIVER_EMBEDDED: "1", CUA_DRIVER_HOST_BUNDLE_ID: CUA_HOST_BUNDLE_ID } as const;
const EMBEDDED_ARGS = Object.entries(EMBEDDED_ENV).map(([key, value]) => `${key}=${value}`);
const AX_PROMPT = "ObjC.import('ApplicationServices'); $.AXIsProcessTrustedWithOptions($({AXTrustedCheckOptionPrompt: true}))";
const START_MS = 10_000;
const STEP_MS = 100;
const RETRY_MS = 5 * 60 * 1000;

export type CuaDriverSource = { readonly kind: "bundled"; readonly path: string } | { readonly kind: "installed" };

export interface CuaDriverRoute {
  readonly source: () => Promise<CuaDriverSource>;
  readonly socket: (path: string) => Promise<string>;
}

export interface CuaSourceOptions {
  readonly now?: () => number;
  readonly retryMs?: number;
  readonly onBundledChanged?: () => void;
}

export interface DaemonChild {
  kill(): void;
  once(event: "exit" | "error", listener: () => void): unknown;
}

export interface EmbeddedDaemonOptions {
  readonly socketPath: string;
  readonly spawnDaemon?: (path: string, socket: string) => DaemonChild;
  readonly startMs?: number;
}

const INSTALLED: CuaDriverSource = { kind: "installed" };

export function bundledCuaCandidates(home: string): readonly string[] {
  return ["/Applications", join(home, "Applications")].map((dir) => join(dir, "Maru.app", "Contents", "Resources", "cua-driver", "cua-driver"));
}

export async function findBundledCua(candidates: readonly string[], run: CommandRunner): Promise<CuaDriverSource> {
  for (const candidate of candidates) {
    try {
      await stat(candidate);
    } catch {
      continue;
    }
    const verified = await run("codesign", ["--verify", "--strict", `--test-requirement==${REQUIREMENT}`, candidate]);
    if (verified.code === 0) return { kind: "bundled", path: candidate };
  }
  return INSTALLED;
}

export async function fileIdentity(path: string): Promise<string | null> {
  try {
    const info = await stat(path);
    return `${String(info.ino)}:${String(info.size)}:${String(info.mtimeMs)}`;
  } catch {
    return null;
  }
}

export function trackedCuaSource(
  candidates: readonly string[],
  run: CommandRunner,
  options: CuaSourceOptions = {},
): () => Promise<CuaDriverSource> {
  const now = options.now ?? Date.now;
  const retryMs = options.retryMs ?? RETRY_MS;
  let last: { readonly key: string; readonly at: number; readonly source: CuaDriverSource } | null = null;
  let inflight: { readonly key: string; readonly promise: Promise<CuaDriverSource> } | null = null;

  return async () => {
    const identities = await Promise.all(candidates.map(fileIdentity));
    const key = identities.map((identity) => identity ?? "-").join("|");
    const unverifiable = identities.some((identity) => identity !== null);
    if (last?.key === key && (last.source.kind === "bundled" || !unverifiable || now() - last.at < retryMs)) return last.source;
    if (inflight?.key === key) return inflight.promise;
    const promise = findBundledCua(candidates, run)
      .then((source) => {
        const previous = last?.source;
        last = { key, at: now(), source };
        if (previous?.kind === "bundled") options.onBundledChanged?.();
        return source;
      })
      .finally(() => {
        if (inflight?.promise === promise) inflight = null;
      });
    inflight = { key, promise };
    return promise;
  };
}

export function cuaRunner(base: CommandRunner, route: CuaDriverRoute): CommandRunner {
  return async (command, args, stdin) => {
    if (command !== "cua-driver") return base(command, args, stdin);
    const source = await route.source();
    if (source.kind === "installed") return base(command, args, stdin);
    const [verb, ...rest] = args;
    if (verb === "permissions" && rest[0] === "grant") return grantAsHost(base);
    if (verb !== "call") return base("/usr/bin/env", [...EMBEDDED_ARGS, source.path, ...args], stdin);
    let socket: string;
    try {
      socket = await route.socket(source.path);
    } catch (error) {
      return { code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
    return base("/usr/bin/env", [...EMBEDDED_ARGS, source.path, "call", "--socket", socket, ...rest], stdin);
  };
}

async function grantAsHost(base: CommandRunner): Promise<CommandResult> {
  const accessibility = await base("/usr/bin/osascript", ["-l", "JavaScript", "-e", AX_PROMPT]);
  const dir = await mkdtemp(join(tmpdir(), "maru-cua-grant-"));
  try {
    await base("/usr/sbin/screencapture", ["-x", join(dir, "probe.png")]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (accessibility.code !== 0) return { code: accessibility.code, stdout: "", stderr: accessibility.stderr };
  return { code: 0, stdout: JSON.stringify({ guide: "started" }), stderr: "" };
}

export type EmbeddedDaemon = ((path: string) => Promise<string>) & { readonly stop: () => void };

export function embeddedDaemon(options: EmbeddedDaemonOptions): EmbeddedDaemon {
  const spawnDaemon = options.spawnDaemon ?? spawnEmbedded;
  const startMs = options.startMs ?? START_MS;
  let running: { readonly path: string; readonly stamp: string | null; readonly child: DaemonChild | null } | null = null;
  let starting: Promise<string> | null = null;

  const start = async (path: string): Promise<string> => {
    const stamp = await fileIdentity(path);
    if (running !== null && (running.path !== path || running.stamp !== stamp)) {
      running.child?.kill();
      running = null;
    } else if (await accepts(options.socketPath)) {
      running ??= { path, stamp, child: null };
      return options.socketPath;
    }
    await rm(options.socketPath, { force: true });
    const child = spawnDaemon(path, options.socketPath);
    const life = { exited: false };
    const gone = (): void => {
      life.exited = true;
      if (running?.child === child) running = null;
    };
    child.once("exit", gone);
    child.once("error", gone);
    running = { path, stamp, child };
    for (let waited = 0; waited < startMs && !life.exited; waited += STEP_MS) {
      if (await accepts(options.socketPath)) return options.socketPath;
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    }
    child.kill();
    running = null;
    throw new Error("The cua-driver bundled with Maru did not start.");
  };

  const socket = (path: string): Promise<string> => {
    starting ??= start(path).finally(() => {
      starting = null;
    });
    return starting;
  };
  const stop = (): void => {
    running?.child?.kill();
    running = null;
  };
  return Object.assign(socket, { stop });
}

function accepts(socket: string): Promise<boolean> {
  return new Promise((resolve) => {
    const client = connect(socket);
    client.once("connect", () => {
      client.destroy();
      resolve(true);
    });
    client.once("error", () => {
      resolve(false);
    });
  });
}

function spawnEmbedded(path: string, socket: string): DaemonChild {
  const child = spawn(path, ["serve", "--embedded", "--socket", socket], { env: { ...process.env, ...EMBEDDED_ENV }, stdio: "ignore" });
  child.unref();
  return child;
}

const codesignRunner: CommandRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(command, [...args], { timeout: 30_000, encoding: "utf8" }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : 1, stdout, stderr });
    });
  });

const daemon = embeddedDaemon({ socketPath: join(resolveDataDir(process.env), "cua-driver.sock") });
const tracked = trackedCuaSource(bundledCuaCandidates(homedir()), codesignRunner, { onBundledChanged: daemon.stop });

export const cuaDriverRoute: CuaDriverRoute = {
  source: () => (process.platform === "darwin" ? tracked() : Promise.resolve(INSTALLED)),
  socket: daemon,
};
