import { join } from "node:path";
import { createServer, type Server as HttpServer } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { PROTOCOL_VERSION, type EventFrame } from "@chaeyn/maru-protocol";
import { closeSignIns } from "../accounts/sign-in.js";
import { createMcpClient } from "../connectors/client.js";
import { replaceCachedTools, type McpClient } from "../connectors/connectors.js";
import { migrate, newestSeq, openDatabase } from "../db/database.js";
import { arrivalFile, importArrivedSecrets } from "../primary/arrival.js";
import { BundleOffer, type CarryTargets } from "../primary/carry.js";
import type { DialReach } from "../primary/dial.js";
import { handOver } from "../primary/handover.js";
import { MoveLock } from "../primary/lock.js";
import { handOverSource } from "../primary/move.js";
import { startRetire } from "../primary/retire.js";
import { sshCarryTargets } from "../primary/ssh-carry.js";
import { moveRecordFile, toMove } from "../primary/record.js";
import {
  interruptRunningTurns,
  setToolRunner,
  unavailableTool,
  type ProviderSource,
  type StoredToolCall,
  type ToolOutcome,
} from "../loop/engine.js";
import { ensureShippedSkills } from "../skills/skills.js";
import { updateInstalledCatalogPlugins } from "../plugins/update.js";
import { installToolRunner } from "../tools/run.js";
import { SCHEMA_VERSION } from "../db/schema.js";
import { startCapacitySweep, type CapacityProbe } from "../devices/capacity.js";
import { refreshSshAgents } from "../agents/ssh.js";
import { registerPrimary } from "../devices/devices.js";
import { PairingCodes } from "../devices/pairing.js";
import { startBackupSchedule, type DeviceOf } from "../backup/schedule.js";
import { startDailyJob } from "../daily/daily.js";
import { startDesktopIdleLoop } from "../desktop/lifecycle.js";
import { remoteDesktop } from "../desktop/remote.js";
import { spawnRunner, type CommandRunner } from "../desktop/runner.js";
import { ensureDesktopConnection, seedDesktopPlugin } from "../desktop/seed.js";
import { seedDocumentsPlugin } from "../documents/mcp/seed.js";
import { migrateGoogleSplit } from "../plugins/migrate-google.js";
import { closeDocumentStore } from "../documents/store.js";
import { engineGuardActive } from "../engines/resolve.js";
import { startManifestRefresh } from "../models/manifest.js";
import { noteSecretsUnlocked, startModelMaintenance } from "../models/refresh.js";
import { noteSchedule, startScheduler } from "../routines/scheduler.js";
import { skillLoopJob } from "../skills/loop.js";
import { skillLoopHost } from "../skills/host.js";
import { createSkillReflector } from "../skills/reflector.js";
import { startHooks } from "../hooks/runs.js";
import { createWorkerWatcher } from "../workers/launch.js";
import { pullWorkerEvents } from "../workers/joined-events.js";
import { createMacICloud } from "../icloud-mac/device.js";
import { withMacICloud } from "../icloud-mac/route.js";
import { deviceAsks } from "../join/ask.js";
import type { Services } from "../protocol/dispatch.js";
import type { FetchLike } from "../providers/index.js";
import { Hub } from "../protocol/hub.js";
import { stopAdapters, syncAdapters } from "../workers/adapters.js";
import { loadConfig } from "./config.js";
import { HOST_ID_FILENAME, readOrCreateHostId } from "./host-id.js";
import { DaemonError } from "./errors.js";
import type { Keychain } from "../secrets/keychain.js";
import { openSecretStore, secretsFile, type SecretStore } from "../secrets/store.js";
import { handleHttp } from "./http.js";
import { startJoinedDaemon } from "../join/daemon.js";
import type { ReportTimer } from "../join/report.js";
import { fileExists, joinFile } from "../join/files.js";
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
} from "./listen.js";
import { createLogger, type Logger } from "./log.js";
import { runEnvOf } from "./run-env.js";
import { createUploadStore, removeUploadRoot } from "../import/agents/upload.js";
import { createTicketStore } from "../terminal/tickets.js";
import { attachTerminals, loadNodePty, type SpawnPty } from "../terminal/attach.js";
import {
  DEFAULT_HOST,
  assertDataDirAllowed,
  assertLoopbackHost,
  assertSocketPathLength,
  dataPaths,
  type DataPaths,
} from "./paths.js";
import type { DaemonStatus } from "./status.js";
import { attachWebSocket, type WebSocketHub } from "./websocket.js";
import { releaseFeedUrl, startReleaseCheck } from "../release/check.js";
import { systemSelfUpdate } from "../release/update.js";
import { serverVersion } from "../release/version.js";

export { STOP_DEADLINE_MS } from "./listen.js";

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
  readonly join?: string;
  readonly code?: string;
  readonly retryMs?: number;
  readonly idleMs?: number;
  readonly reportTimer?: ReportTimer;
  readonly onJoinEvent?: (frame: EventFrame) => void;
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
  readonly runEnv?: NodeJS.ProcessEnv;
  /**
   * Sealing platform for the sealed store. Tests pass `linux`, or a fake
   * `keychain`, so this process never runs the `security` command.
   */
  readonly platform?: NodeJS.Platform;
  /** How desktop lifecycle runs Docker, cua-driver, and aside. Tests pass a fake. */
  readonly desktopRun?: CommandRunner;
  /** How a Mac primary runs osascript for iCloud on this Mac (spec 0049). Tests pass a fake. */
  readonly icloudRun?: CommandRunner;
  /** Replaces the macOS Keychain. Tests pass a fake. Production omits this. */
  readonly keychain?: Keychain;
  /** Provider HTTP calls. Tests pass a fake. The default is the global fetch. */
  readonly fetch?: FetchLike;
  readonly mediaLimitBytes?: number;
  /** Clock for upload tickets and media signatures. Tests move it forward. */
  readonly now?: () => Date;
  /** Replaces the 2 GB import upload cap. Tests pass a small number. */
  readonly importUploadLimitBytes?: number;
  /** Tool listing. Tests pass a fake. The default connects when a connection is used. */
  readonly mcp?: McpClient;
  /** Model calls. Tests pass a fake. The default loads the account's provider. */
  readonly loadProvider?: ProviderSource;
  readonly ready?: (services: Services) => void;
  /** How the source reaches a move's target. Tests pass an in-process target. The default runs ssh. */
  readonly carryTargets?: CarryTargets;
  /** Starts `maru primary retire` after the hand-over. Tests pass their own. The default outlives the service. */
  readonly retire?: () => void;
  /** How the source dials a move's reach. The default runs an ssh forward for an ssh reach. */
  readonly dialReach?: DialReach;
  readonly loadPty?: () => Promise<SpawnPty>;
  readonly workerWatchMs?: number;
  /** Reads an ssh device's capacity. Tests pass fixed values. The default runs a script over ssh. */
  readonly probeCapacity?: CapacityProbe;
  /** Device numbers for the backup same-disk check. Tests pass a fake. The default reads `stat`. */
  readonly deviceOf?: DeviceOf;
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
  /** Present on a primary. Ends device sockets without stopping the daemon. */
  dropClients?(): void;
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
  readonly stopWorkers: () => Promise<void>;
}

/**
 * Start `maru serve` in this process: data directory, `config.json`, the
 * database, a mode 0600 Unix socket, and loopback HTTP and WebSocket on one port.
 */
export async function startDaemon(options: ServeOptions): Promise<RunningDaemon> {
  if (options.join !== undefined) return startJoinedDaemon({ ...options, join: options.join });
  if (await fileExists(joinFile(options.dataDir))) {
    throw new DaemonError("refused", "this data directory is joined to a primary; run maru serve --join <primary>");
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
    await closeQuietly(() => started.stopWorkers());
    stopAdapters(started.db);
    closeSignIns();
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

  return { ...started.state, secrets: started.secrets, close, dropClients: () => { started.sockets.dropClients(); } };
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
  const inner =
    options.mcp ??
    createMcpClient({
      env: options.env ?? process.env,
      dataDir: paths.root,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      onToolsChanged(session, tools) {
        const live = holder.services;
        if (live === undefined) return;
        void replaceCachedTools(live.db, live.secrets, session, tools, live.now().toISOString()).catch(() => undefined);
      },
    });
  const icloudPlatform = options.platform ?? process.platform;
  const mcp = withMacICloud(inner, {
    db: () => db,
    asks: () => deviceAsks(db),
    local:
      icloudPlatform === "darwin"
        ? createMacICloud({ platform: icloudPlatform, ...(options.icloudRun === undefined ? {} : { run: options.icloudRun }) })
        : null,
  });
  const runEnv = runEnvOf(options.runEnv ?? process.env);
  const now = options.now ?? (() => new Date());
  const hub = new Hub(db, { dataDir: paths.root, runEnv });
  let move: MoveLock;
  try {
    move = new MoveLock({
      file: moveRecordFile(paths.root),
      arrivalFile: arrivalFile(paths.root),
      now,
      pass: (data) => {
        if (holder.services !== undefined) hub.pass({ event: "move", seq: newestSeq(db), data });
      },
      unlocked: () => {
        noteSchedule(db);
      },
    });
  } catch (error) {
    db.close();
    await closeQuietly(() => secrets.close());
    await closeQuietly(() => logger.close());
    throw error;
  }
  const services: Services = {
    db,
    hub,
    pairing: new PairingCodes(),
    secrets,
    fetch: options.fetch ?? globalThis.fetch,
    mcp,
    now,
    dataDir: paths.root,
    runEnv,
    tickets: createTicketStore(now),
    move,
    carry: {
      targets: options.carryTargets ?? sshCarryTargets(options.env ?? process.env, options.home),
      bundle: new BundleOffer(),
      port: () => state.port,
      retire:
        options.retire ??
        (() => {
          startRetire({
            dataDir: paths.root,
            platform: options.platform ?? process.platform,
            env: options.env ?? process.env,
            execPath: process.execPath,
            scriptPath: process.argv[1] ?? "",
          });
        }),
      ...(options.dialReach === undefined ? {} : { dial: options.dialReach }),
    },
    uploads: createUploadStore(paths.root, now),
    ...(options.mediaLimitBytes === undefined ? {} : { mediaLimitBytes: options.mediaLimitBytes }),
    ...(options.deviceOf === undefined ? {} : { deviceOf: options.deviceOf }),
    ...(options.probeCapacity === undefined ? {} : { probeCapacity: options.probeCapacity }),
    ...(options.importUploadLimitBytes === undefined ? {} : { importUploadLimitBytes: options.importUploadLimitBytes }),
    ...(options.loadProvider === undefined ? {} : { loadProvider: options.loadProvider }),
    loadPty: options.loadPty ?? loadNodePty,
    log: (level, event, fields) => {
      logger.write(level, event, fields);
    },
    platform: options.platform ?? process.platform,
    ...(options.desktopRun === undefined ? {} : { desktopRun: options.desktopRun }),
    selfUpdate: systemSelfUpdate({
      current: serverVersion,
      port: () => state.port,
      env: process.env,
      platform: options.platform ?? process.platform,
    }),
  };
  holder.services = services;
  const tcp = createServer(handleHttp(() => snapshot(state), services, "tcp"));
  const unix = createServer(handleHttp(() => snapshot(state), services, "unix", async (passphrase) => {
    try {
      await secrets.unlock(passphrase);
      noteSecretsUnlocked(services);
      void syncAdapters(services).catch(() => undefined);
      return { ok: true };
    } catch (error) {
      if (error instanceof DaemonError) return { ok: false, code: error.code, message: error.message };
      return { ok: false, code: "internal", message: "unlock failed" };
    }
  }));
  ignoreClientErrors(tcp);
  ignoreClientErrors(unix);
  let sockets: WebSocketHub | undefined;
  let stopDesktopIdle: (() => void) | undefined;
  let previousRunner: ((call: StoredToolCall) => Promise<ToolOutcome>) | undefined;
  try {
    migrate(db);
    try {
      await migrateGoogleSplit(db, paths.root, services.now().toISOString(), "local", secrets);
    } catch (error) {
      const message = error instanceof Error ? error.message : "the Google plugins were not split";
      logger.write("error", "google plugin split", { message });
    }
    registerPrimary(db, services.now().toISOString());
    try {
      seedDocumentsPlugin(db, paths.root, services.now().toISOString());
    } catch (error) {
      const message = error instanceof Error ? error.message : "the documents plugin was not installed";
      logger.write("error", "documents plugin", { message });
    }
    try {
      const seededAt = services.now().toISOString();
      seedDesktopPlugin(db, paths.root, seededAt);
      await ensureDesktopConnection(db, secrets, seededAt);
    } catch (error) {
      const message = error instanceof Error ? error.message : "the desktop plugin was not installed";
      logger.write("error", "desktop plugin", { message });
    }
    try {
      await updateInstalledCatalogPlugins(db, secrets, paths.root, services.now().toISOString(), "local", {
        log(message) {
          logger.write("error", "plugin update", { message });
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "catalog plugins were not updated";
      logger.write("error", "plugin update", { message });
    }
    interruptRunningTurns(db, services.now().toISOString());
    await removeUploadRoot(paths.root);
    previousRunner = installToolRunner({ db, dataDir: paths.root, secrets, mcp, fetch: services.fetch });
    sockets = attachWebSocket(tcp, logger, services, attachTerminals(services, options.loadPty ?? loadNodePty), options.pingIntervalMs);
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
    await importArrival(services, logger);
    options.ready?.(services);
    finishHandOver(services, logger);
    void syncAdapters(services).catch(() => undefined);
    const maintenance = startModelMaintenance(services);
    const manifestRefresh = engineGuardActive()
      ? { stop() {} }
      : startManifestRefresh({
          dataDir: paths.root,
          fetch: (input, init) => globalThis.fetch(input, init),
          now: () => services.now(),
        });
    const releaseCheck = engineGuardActive()
      ? { stop() {} }
      : startReleaseCheck({
          fetch: (input, init) => globalThis.fetch(input, init),
          feedUrl: releaseFeedUrl(process.env),
          current: serverVersion,
          onNewer: (latest) => {
            logger.write("info", "release available", { latest, current: serverVersion() });
          },
        });
    const skills = skillLoopHost(services);
    const stopScheduler = startScheduler(services, undefined, [skillLoopJob(skills)], () => move.refusal() !== null);
    const reflector = createSkillReflector(skills);
    const stopHooks = startHooks(services);
    const stopDaily = startDailyJob(services);
    const stopBackup = startBackupSchedule({
      ...services,
      logger: {
        warn(message) {
          logger.write("error", "backup", { message });
        },
      },
    });
    const watcher = createWorkerWatcher(services, options.workerWatchMs);
    watcher.start();
    const stopWorkerEvents = deviceAsks(db).onConnect((device) => void pullWorkerEvents(services, device).catch(() => undefined));
    const stopCapacity = startCapacitySweep(services);
    stopDesktopIdle = startDesktopIdleLoop({
      dataDir: paths.root,
      now: services.now,
      db,
      run: services.desktopRun ?? spawnRunner,
      remote: remoteDesktop(db),
    });
    void refreshSshAgents(services);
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
        manifestRefresh.stop();
        releaseCheck.stop();
        maintenance.stop();
        reflector.stop();
        stopScheduler();
        stopHooks();
        stopDaily();
        stopBackup();
        stopCapacity();
        stopDesktopIdle?.();
        closeDocumentStore(db);
        move.close();
        services.uploads?.close();
      },
      stopWorkers: () => {
        stopWorkerEvents();
        return watcher.stop();
      },
    };
  } catch (error) {
    const attached = sockets;
    if (attached !== undefined) await closeQuietly(() => attached.close());
    await closeQuietly(() => closeServer(tcp));
    await closeQuietly(() => closeServer(unix));
    await closeQuietly(() => unlinkIfPresent(paths.socketPath));
    stopDesktopIdle?.();
    if (previousRunner !== undefined) setToolRunner(previousRunner);
    services.uploads?.close();
    await closeQuietly(() => mcp.close?.() ?? Promise.resolve());
    db.close();
    await closeQuietly(() => secrets.close());
    await closeQuietly(() => logger.close());
    throw error;
  }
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

/** After the commit point a restart finishes the hand-over (spec 0038, When a step fails). */
function finishHandOver(services: Services, logger: Logger): void {
  const record = services.move.handedOver();
  if (record === null) return;
  void handOver(handOverSource(services), toMove(record)).catch((error: unknown) => {
    logger.write("error", "move.handover", { move: record.id, message: error instanceof Error ? error.message : "failed" });
  });
}

/** A held target seals the carried secrets under its own key at its first start (spec 0038, Secrets). */
async function importArrival(services: Services, logger: Logger): Promise<void> {
  const arrival = services.move.arrival();
  if (arrival === null) return;
  try {
    const count = await importArrivedSecrets({ dataDir: services.dataDir, arrival, secrets: services.secrets });
    if (count > 0) logger.write("info", "move.secrets", { move: arrival.move.id, count });
  } catch (error) {
    logger.write("error", "move.secrets", { move: arrival.move.id, message: error instanceof Error ? error.message : "failed" });
  }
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

