import { createServer } from "node:http";
import { hostname } from "node:os";
import { PROTOCOL_VERSION, type EventFrame } from "@chaeyn/maru-protocol";
import type { SpawnPty } from "@chaeyn/maru-runner";
import { migrate, openDatabase } from "../db/database.js";
import { SCHEMA_VERSION } from "../db/schema.js";
import { loadConfig } from "../daemon/config.js";
import { DaemonError } from "../daemon/errors.js";
import {
  armExitDeadline,
  assertListenPort,
  boundPort,
  closeQuietly,
  closeServer,
  ensureLayout,
  ignoreClientErrors,
  listenTcp,
  listenUnix,
  prepareSocket,
  unlinkIfPresent,
  writeStderr,
} from "../daemon/listen.js";
import { createLogger } from "../daemon/log.js";
import { runEnvOf } from "../daemon/run-env.js";
import { readLocalCapacity } from "../devices/capacity.js";
import {
  DEFAULT_HOST,
  assertDataDirAllowed,
  assertLoopbackHost,
  assertSocketPathLength,
  dataPaths,
  type DataPaths,
} from "../daemon/paths.js";
import type { DaemonStatus } from "../daemon/status.js";
import { secretsFile, type SecretStore } from "../secrets/store.js";
import {
  fileExists,
  newDeviceKey,
  readDeviceKey,
  readJoin,
  writeDeviceKey,
  writeJoin,
  type JoinRecord,
} from "./files.js";
import { SettingsCache } from "./cache.js";
import { handleJoinedHttp } from "./http.js";
import { PrimaryLink } from "./link.js";
import { createDeviceRequests, pingHandler, type DeviceRequestHandlers } from "./requests.js";
import { pairWithPrimary } from "./pair.js";
import { parsePrimary, type PrimaryAddress } from "./primary.js";
import { startCapacityReports, type ReportTimer } from "./report.js";
import { joinedSecretStore } from "./secrets.js";
import {
  countDeviceWorkers,
  startWorkerWatch,
  workerEventHandlers,
  type WorkerWatch,
  type WorkerWatchTimer,
} from "./worker-events.js";
import { workerRequestHandlers } from "./worker-requests.js";
import { terminalRequestHandlers } from "./terminal-requests.js";
import { reportOwnAgents } from "./agents.js";

export const SEQ_WRITE_MS = 1_000;

export interface JoinOptions {
  readonly dataDir: string;
  readonly join: string;
  readonly code?: string;
  readonly host?: string;
  readonly port?: number;
  readonly home?: string;
  readonly runEnv?: NodeJS.ProcessEnv;
  readonly stderr?: (line: string) => void;
  readonly fetch?: typeof fetch;
  readonly retryMs?: number;
  readonly idleMs?: number;
  readonly reportTimer?: ReportTimer;
  readonly watchTimer?: WorkerWatchTimer;
  readonly onJoinEvent?: (frame: EventFrame) => void;
  readonly deviceRequests?: DeviceRequestHandlers;
  readonly loadPty?: () => Promise<SpawnPty>;
  readonly exitProcess?: boolean;
}

export interface JoinedDaemon extends DaemonStatus {
  readonly secrets: SecretStore;
  status(): DaemonStatus;
  close(): Promise<void>;
}

export async function startJoinedDaemon(options: JoinOptions): Promise<JoinedDaemon> {
  const host = options.host ?? DEFAULT_HOST;
  assertLoopbackHost(host);
  if (options.port !== undefined) assertListenPort(options.port);
  assertDataDirAllowed(options.dataDir, options.home);
  const primary = parsePrimary(options.join);
  const paths = dataPaths(options.dataDir);
  assertSocketPathLength(paths.socketPath);
  const record = await joinRecord(paths, primary, options);
  const privateKey = await readDeviceKey(paths.root, record.publicKey);

  const { listenPort } = await loadConfig(paths.configPath, options.port);
  const logger = await createLogger(paths.logFile, options.stderr ?? writeStderr);
  const db = openDatabase(paths.databasePath);
  const secrets = joinedSecretStore(secretsFile(paths.root));
  const saver = seqSaver(paths.root, record, (message) => {
    logger.write("error", "join-save", { message });
  });
  let cache: SettingsCache | null = null;
  const requests = createDeviceRequests({
    "device.ping": pingHandler(record.device),
    ...workerRequestHandlers({ db, dataDir: paths.root, runEnv: runEnvOf(options.runEnv ?? process.env) }),
    ...workerEventHandlers({ db, dataDir: paths.root, runEnv: runEnvOf(options.runEnv ?? process.env) }),
    ...terminalRequestHandlers({
      dataDir: paths.root,
      runEnv: runEnvOf(options.runEnv ?? process.env),
      ...(options.loadPty === undefined ? {} : { loadPty: options.loadPty }),
    }),
    ...options.deviceRequests,
  });
  const link = new PrimaryLink({
    socketUrl: primary.socketUrl,
    device: record.device,
    privateKey,
    lastSeq: record.lastSeq,
    log: (level, event, fields) => {
      if (fields === undefined) logger.write(level, event);
      else logger.write(level, event, fields);
    },
    onSeq: saver.note,
    onEvent: (frame) => {
      options.onJoinEvent?.(frame);
      return cache?.onFrame(frame) ?? false;
    },
    onConnected: (resumed) => {
      cache?.onConnected(resumed);
      void reportOwnAgents(link, runEnvOf(options.runEnv ?? process.env)).catch(() => undefined);
      reporter.report();
    },
    onAsk: requests.receive,
    onDropped: requests.dropped,
    ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
    ...(options.idleMs === undefined ? {} : { idleMs: options.idleMs }),
  });
  const reporter = startCapacityReports({
    read: () => readLocalCapacity(countDeviceWorkers(db)),
    send: async (report) => {
      const frame = await link.call("device.report", report);
      if (!frame.ok) throw new Error(frame.error.message);
    },
    connected: () => link.state() === "connected",
    fail: (message) => {
      logger.write("error", "join-report", { message });
    },
    ...(options.reportTimer === undefined ? {} : { timer: options.reportTimer }),
  });
  const gate = { link, cache: () => cache };
  const base = {
    pid: process.pid,
    dataDir: paths.root,
    host,
    socketPath: paths.socketPath,
    protocol: PROTOCOL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    startedAt: new Date().toISOString(),
  };
  let port = listenPort;
  const status = (): DaemonStatus => ({
    ...base,
    port,
    join: { primary: record.primary, device: record.device, state: link.state(), lastSeq: link.lastSeq() },
  });
  const tcp = createServer(handleJoinedHttp(status, "tcp", gate));
  const unix = createServer(handleJoinedHttp(status, "unix", gate));
  ignoreClientErrors(tcp);
  ignoreClientErrors(unix);
  let watch: WorkerWatch | null = null;
  const shutdown = async (): Promise<void> => {
    watch?.stop();
    reporter.stop();
    await closeQuietly(() => link.stop());
    await closeQuietly(() => saver.flush());
    await closeQuietly(() => closeServer(tcp));
    await closeQuietly(() => closeServer(unix));
    await closeQuietly(() => unlinkIfPresent(paths.socketPath));
    db.close();
    await closeQuietly(() => logger.close());
  };
  try {
    migrate(db);
    watch = startWorkerWatch({
      db,
      dataDir: paths.root,
      runEnv: runEnvOf(options.runEnv ?? process.env),
      fail: (message) => {
        logger.write("error", "join-workers", { message });
      },
      ...(options.watchTimer === undefined ? {} : { timer: options.watchTimer }),
    });
    cache = new SettingsCache(db, link, (level, event, fields) => {
      if (fields === undefined) logger.write(level, event);
      else logger.write(level, event, fields);
    });
    await listenTcp(tcp, listenPort, host);
    port = boundPort(tcp);
    await prepareSocket(paths.socketPath);
    await listenUnix(unix, paths.socketPath);
  } catch (error) {
    await shutdown();
    throw error;
  }
  logger.write("info", "listening", { host, port, socket: paths.socketPath, pid: base.pid, primary: record.primary });
  link.start();

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    armExitDeadline(options.exitProcess);
    logger.write("info", "stopping");
    await shutdown();
  };
  return { ...status(), secrets, status, close };
}

async function joinRecord(paths: DataPaths, primary: PrimaryAddress, options: JoinOptions): Promise<JoinRecord> {
  const existing = await readJoin(paths.root);
  if (existing !== null) {
    if (options.code !== undefined) {
      throw new DaemonError("refused", `this data directory already joined ${existing.primary}; drop --code`);
    }
    if (existing.primary !== primary.origin) {
      throw new DaemonError("refused", `this data directory joined ${existing.primary}; join another primary from a new data directory`);
    }
    await ensureLayout(paths);
    return existing;
  }
  if ((await fileExists(secretsFile(paths.root))) || (await fileExists(paths.databasePath))) {
    throw new DaemonError("refused", "this data directory belongs to a primary; join from a new data directory");
  }
  if (options.code === undefined) {
    throw new DaemonError("refused", "this data directory has not joined a primary; add --code <code> from maru device pair <name> --joined");
  }
  await ensureLayout(paths);
  const key = newDeviceKey();
  const device = await pairWithPrimary({
    primary,
    code: options.code,
    publicKey: key.publicKey,
    name: deviceName(),
    fetch: options.fetch ?? globalThis.fetch,
  });
  await writeDeviceKey(paths.root, key.privateKey);
  const record: JoinRecord = { primary: primary.origin, device, publicKey: key.publicKey, lastSeq: null };
  await writeJoin(paths.root, record);
  return record;
}

function deviceName(): string {
  const name = hostname().trim().slice(0, 200);
  return name.length > 0 ? name : "joined device";
}

interface SeqSaver {
  readonly note: (seq: number) => void;
  readonly flush: () => Promise<void>;
}

function seqSaver(root: string, record: JoinRecord, fail: (message: string) => void): SeqSaver {
  let saved = record.lastSeq;
  let latest = record.lastSeq;
  let timer: NodeJS.Timeout | null = null;
  let writing: Promise<void> = Promise.resolve();
  const write = (): Promise<void> => {
    timer = null;
    const seq = latest;
    if (seq === saved) return writing;
    writing = writing
      .then(() => writeJoin(root, { ...record, lastSeq: seq }))
      .then(
        () => {
          saved = seq;
        },
        (error: unknown) => {
          fail(error instanceof Error ? error.message : "write failed");
        },
      );
    return writing;
  };
  return {
    note: (seq) => {
      latest = seq;
      if (timer !== null) return;
      timer = setTimeout(() => {
        void write();
      }, SEQ_WRITE_MS);
      timer.unref();
    },
    flush: () => {
      if (timer !== null) clearTimeout(timer);
      return write();
    },
  };
}
