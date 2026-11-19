import { chmod, mkdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createServer, type Server as HttpServer } from "node:http";
import { connect } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import type { Duplex } from "node:stream";
import { PROTOCOL_VERSION } from "@chaeyn/maru-protocol";
import { createMcpClient } from "../connectors/client.js";
import { replaceCachedTools, type McpClient } from "../connectors/connectors.js";
import { migrate, openDatabase } from "../db/database.js";
import {
  interruptRunningTurns,
  setToolRunner,
  unavailableTool,
  type ProviderSource,
  type StoredToolCall,
  type ToolOutcome,
} from "../loop/engine.js";
import { ensureShippedSkills } from "../skills/skills.js";
import { installToolRunner } from "../tools/run.js";
import { SCHEMA_VERSION } from "../db/schema.js";
import { PairingCodes } from "../devices/pairing.js";
import { noteSecretsUnlocked, startModelMaintenance } from "../models/refresh.js";
import type { Services } from "../protocol/dispatch.js";
import type { FetchLike } from "../providers/index.js";
import { Hub } from "../protocol/hub.js";
import { loadConfig } from "./config.js";
import { HOST_ID_FILENAME, readOrCreateHostId } from "./host-id.js";
import { DaemonError, errorCode } from "./errors.js";
import type { Keychain } from "../secrets/keychain.js";
import { openSecretStore, secretsFile, type SecretStore } from "../secrets/store.js";
import { handleHttp } from "./http.js";
import { createLogger, type Logger } from "./log.js";
import {
  DEFAULT_HOST,
  DIRECTORY_MODE,
  SOCKET_MODE,
  assertDataDirAllowed,
  assertLoopbackHost,
  assertSocketPathLength,
  dataPaths,
  type DataPaths,
} from "./paths.js";
import type { DaemonStatus } from "./status.js";
import { attachWebSocket, type WebSocketHub } from "./websocket.js";

/**
 * How long `maru serve` waits for shutdown before it exits anyway.
 * `systemctl stop` and `launchctl bootout` have to be able to restart the daemon.
 */
export const STOP_DEADLINE_MS = 5_000;

export interface ServeOptions {
  /** Data directory. `MARU_HOME` is resolved by the CLI before this is called. */
  readonly dataDir: string;
  /** Defaults to 127.0.0.1. Any host that is not a loopback literal is refused. */
  readonly host?: string;
  /**
   * Overrides `config.json` when it is from 1 to 65535, and is saved.
   * `0` asks the OS for a port and is not saved.
   */
  readonly port?: number;
  /** Accepted and refused. Joining another daemon is a later phase. */
  readonly join?: string;
  /** Home directory used only to recognize the OpenClaw state directory. */
  readonly home?: string;
  /** Receives the same JSON lines as `logs/daemon.log`. Defaults to stderr. */
  readonly stderr?: (line: string) => void;
  /** WebSocket ping interval. Defaults to 25 seconds (spec §2.10); tests shorten it. */
  readonly pingIntervalMs?: number;
  /**
   * Environment the sealing key is read from. Defaults to `process.env`.
   * Tests pass `CREDENTIALS_DIRECTORY` here and do not install a service.
   */
  readonly env?: NodeJS.ProcessEnv;
  /**
   * Sealing platform for the sealed store. Tests pass `linux`, or a fake
   * `keychain`, so this process never runs the `security` command.
   */
  readonly platform?: NodeJS.Platform;
  /** Replaces the macOS Keychain. Tests pass a fake. Production omits this. */
  readonly keychain?: Keychain;
  /** Provider HTTP calls. Tests pass a fake. The default is the global fetch. */
  readonly fetch?: FetchLike;
  readonly mediaLimitBytes?: number;
  /** Tool listing. Tests pass a fake. The default connects when a connection is used. */
  readonly mcp?: McpClient;
  /** Model calls. Tests pass a fake. The default loads the account's provider. */
  readonly loadProvider?: ProviderSource;
  /**
   * When true, exit the process if shutdown is still running after
   * {@link STOP_DEADLINE_MS}, or if a handle is still keeping the loop alive.
   * The `maru` binary sets this. In-process tests leave it unset.
   */
  readonly exitProcess?: boolean;
}

export interface RunningDaemon extends DaemonStatus {
  readonly secrets: SecretStore;
  close(): Promise<void>;
}

interface Started {
  readonly paths: DataPaths;
  readonly host: string;
  readonly logger: Logger;
  readonly secrets: SecretStore;
  readonly db: DatabaseSync;
  readonly tcp: HttpServer;
  readonly unix: HttpServer;
  readonly sockets: WebSocketHub;
  readonly mcp: McpClient;
  readonly state: DaemonStatus;
  readonly stopModels: () => void;
}

/**
 * Start `maru serve` in this process: data directory, `config.json`, the
 * database, a mode 0600 Unix socket, and loopback HTTP and WebSocket on one port.
 */
export async function startDaemon(options: ServeOptions): Promise<RunningDaemon> {
  if (options.join !== undefined) {
    throw new DaemonError("refused", "maru serve --join is not available yet");
  }
  const host = options.host ?? DEFAULT_HOST;
  assertLoopbackHost(host);
  if (options.port !== undefined) assertListenPort(options.port);
  assertDataDirAllowed(options.dataDir, options.home);

  const paths = dataPaths(options.dataDir);
  assertSocketPathLength(paths.socketPath);
  await ensureLayout(paths);
  await readOrCreateHostId(join(paths.root, HOST_ID_FILENAME));
  ensureShippedSkills(paths.root);

  const started = await openListeners(options, paths, host);
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    started.stopModels();
    armExitDeadline(options.exitProcess);
    started.logger.write("info", "stopping");
    await closeQuietly(() => started.sockets.close());
    await closeQuietly(() => closeServer(started.tcp));
    await closeQuietly(() => closeServer(started.unix));
    await closeQuietly(() => unlinkIfPresent(paths.socketPath));
    setToolRunner(unavailableTool);
    await closeQuietly(() => started.mcp.close?.() ?? Promise.resolve());
    started.db.close();
    await closeQuietly(() => started.secrets.close());
    started.logger.write("info", "stopped");
    await started.logger.close();
  };

  return { ...started.state, secrets: started.secrets, close };
}

async function openListeners(options: ServeOptions, paths: DataPaths, host: string): Promise<Started> {
  const sink = options.stderr ?? writeStderr;
  const { listenPort } = await loadConfig(paths.configPath, options.port);
  const logger = await createLogger(paths.logFile, sink);
  let secrets: SecretStore;
  try {
    secrets = await openSecretStore({
      filePath: secretsFile(paths.root),
      env: options.env ?? process.env,
      ...(options.platform === undefined ? {} : { platform: options.platform }),
      ...(options.keychain === undefined ? {} : { keychain: options.keychain }),
      log: (level, event, fields) => {
        if (fields === undefined) logger.write(level, event);
        else logger.write(level, event, fields);
      },
    });
  } catch (error) {
    await closeQuietly(() => logger.close());
    throw error;
  }
  let db: DatabaseSync;
  try {
    db = openDatabase(paths.databasePath);
  } catch (error) {
    await closeQuietly(() => secrets.close());
    await closeQuietly(() => logger.close());
    throw error;
  }
  const state: LiveStatus = {
    pid: process.pid,
    dataDir: paths.root,
    host,
    port: listenPort,
    socketPath: paths.socketPath,
    protocol: PROTOCOL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    startedAt: new Date().toISOString(),
  };
  const holder: { services?: Services } = {};
  const mcp =
    options.mcp ??
    createMcpClient({
      env: options.env ?? process.env,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      onToolsChanged(session, tools) {
        const live = holder.services;
        if (live === undefined) return;
        void replaceCachedTools(live.db, live.secrets, session, tools, live.now().toISOString()).catch(() => undefined);
      },
    });
  const services: Services = {
    db,
    hub: new Hub(db),
    pairing: new PairingCodes(),
    secrets,
    fetch: options.fetch ?? globalThis.fetch,
    mcp,
    now: () => new Date(),
    dataDir: paths.root,
    ...(options.mediaLimitBytes === undefined ? {} : { mediaLimitBytes: options.mediaLimitBytes }),
    ...(options.loadProvider === undefined ? {} : { loadProvider: options.loadProvider }),
  };
  holder.services = services;
  const tcp = createServer(handleHttp(() => snapshot(state), services, "tcp"));
  const unix = createServer(handleHttp(() => snapshot(state), services, "unix", async (passphrase) => {
    try {
      await secrets.unlock(passphrase);
      noteSecretsUnlocked(services);
      return { ok: true };
    } catch (error) {
      if (error instanceof DaemonError) return { ok: false, code: error.code, message: error.message };
      return { ok: false, code: "internal", message: "unlock failed" };
    }
  }));
  ignoreClientErrors(tcp);
  ignoreClientErrors(unix);
  let sockets: WebSocketHub | undefined;
  let previousRunner: ((call: StoredToolCall) => Promise<ToolOutcome>) | undefined;
  try {
    migrate(db);
    interruptRunningTurns(db, services.now().toISOString());
    previousRunner = installToolRunner({ db, dataDir: paths.root, secrets, mcp, fetch: services.fetch });
    sockets = attachWebSocket(tcp, logger, services, options.pingIntervalMs);
    await listenTcp(tcp, listenPort, host);
    state.port = boundPort(tcp);
    await prepareSocket(paths.socketPath);
    await listenUnix(unix, paths.socketPath);
    logger.write("info", "listening", {
      host,
      port: state.port,
      socket: paths.socketPath,
      pid: state.pid,
    });
    const maintenance = startModelMaintenance(services);
    return {
      paths,
      host,
      logger,
      secrets,
      db,
      tcp,
      unix,
      sockets,
      mcp,
      state: snapshot(state),
      stopModels: () => {
        maintenance.stop();
      },
    };
  } catch (error) {
    const attached = sockets;
    if (attached !== undefined) await closeQuietly(() => attached.close());
    await closeQuietly(() => closeServer(tcp));
    await closeQuietly(() => closeServer(unix));
    await closeQuietly(() => unlinkIfPresent(paths.socketPath));
    if (previousRunner !== undefined) setToolRunner(previousRunner);
    await closeQuietly(() => mcp.close?.() ?? Promise.resolve());
    db.close();
    await closeQuietly(() => secrets.close());
    await closeQuietly(() => logger.close());
    throw error;
  }
}

async function ensureLayout(paths: DataPaths): Promise<void> {
  try {
    await mkdir(paths.root, { recursive: true, mode: DIRECTORY_MODE });
    await chmod(paths.root, DIRECTORY_MODE);
    await mkdir(paths.logDir, { recursive: true, mode: DIRECTORY_MODE });
    await chmod(paths.logDir, DIRECTORY_MODE);
  } catch (error) {
    if (errorCode(error) === "ENOTDIR") {
      throw new DaemonError("refused", "the data directory is not a directory", { cause: error });
    }
    throw error;
  }
}

function assertListenPort(port: number): void {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new DaemonError("invalid-port", "port must be an integer from 0 to 65535");
  }
}

function ignoreClientErrors(server: HttpServer): void {
  server.on("clientError", (_error, socket: Duplex) => {
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    else socket.destroy();
  });
}

function listenTcp(server: HttpServer, port: number, host: string): Promise<void> {
  return listen(server, () => {
    server.listen(port, host);
  }).catch((error: unknown) => {
    throw explainListen(error, "tcp", port);
  });
}

async function listenUnix(server: HttpServer, socketPath: string): Promise<void> {
  const previous = process.umask(0o177);
  try {
    await listen(server, () => {
      server.listen(socketPath);
    });
  } catch (error) {
    throw explainListen(error, "unix", 0);
  } finally {
    process.umask(previous);
  }
  await chmod(socketPath, SOCKET_MODE);
}

interface LiveStatus {
  pid: number;
  dataDir: string;
  host: string;
  port: number;
  socketPath: string;
  protocol: number;
  schemaVersion: number;
  startedAt: string;
}

function snapshot(state: LiveStatus): DaemonStatus {
  return {
    pid: state.pid,
    dataDir: state.dataDir,
    host: state.host,
    port: state.port,
    socketPath: state.socketPath,
    protocol: state.protocol,
    schemaVersion: state.schemaVersion,
    startedAt: state.startedAt,
  };
}

function listen(server: HttpServer, start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    try {
      start();
    } catch (error) {
      server.off("error", onError);
      server.off("listening", onListening);
      reject(error instanceof Error ? error : new DaemonError("internal", "listen failed"));
    }
  });
}

function explainListen(error: unknown, kind: "tcp" | "unix", port: number): Error {
  const code = errorCode(error);
  if (kind === "tcp" && code === "EADDRINUSE") {
    return new DaemonError("busy", `port ${String(port)} is already in use`, { cause: error });
  }
  if (kind === "unix" && (code === "EADDRINUSE" || code === "EEXIST")) {
    return new DaemonError("running", "a daemon is already running for this data directory", { cause: error });
  }
  if (error instanceof Error) return error;
  return new DaemonError("internal", "listen failed");
}

function boundPort(server: HttpServer): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new DaemonError("internal", "the HTTP listener has no TCP port");
  }
  return address.port;
}

async function prepareSocket(socketPath: string): Promise<void> {
  try {
    await stat(socketPath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  if (await socketIsLive(socketPath)) {
    throw new DaemonError("running", "a daemon is already running for this data directory");
  }
  await unlink(socketPath);
}

function socketIsLive(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(socketPath);
    const finish = (live: boolean) => {
      socket.destroy();
      resolve(live);
    };
    socket.once("connect", () => {
      finish(true);
    });
    socket.once("error", () => {
      finish(false);
    });
  });
}

function closeServer(server: HttpServer): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function unlinkIfPresent(socketPath: string): Promise<void> {
  try {
    await unlink(socketPath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
}

async function closeQuietly(step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch {
    // A failed cleanup step must not hide the error that started the shutdown.
  }
}

function writeStderr(line: string): void {
  process.stderr.write(line);
}

/**
 * The timer is unref'd, so a finished shutdown does not wait for it.
 * It still fires when some other handle is keeping the loop alive.
 */
function armExitDeadline(exitProcess: boolean | undefined): void {
  if (exitProcess !== true) return;
  const timer = setTimeout(() => {
    process.exit(0);
  }, STOP_DEADLINE_MS);
  timer.unref();
}
