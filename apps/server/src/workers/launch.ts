import { existsSync } from "node:fs";
import { cpus, freemem, homedir, loadavg } from "node:os";
import { join, posix } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Device, Params, Worker } from "@chaeyn/maru-protocol";
import {
  STOP_GRACE_MS,
  isWindowAlive,
  launch,
  parseRunId,
  parseTmuxTarget,
  remotePath,
  type LaunchEngine,
  type RunId,
  type RunState,
  type RunsSource,
  type TmuxTarget,
  windowArg,
} from "@chaeyn/maru-runner";
import type { LoopHost } from "../loop/engine.js";
import type { Caller } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";
import { readBot } from "../bots/bots.js";
import { refreshSshCapacity, sshCapacityProbe, type CapacityProbe } from "../devices/capacity.js";
import { listDevices, readDevice, readFreeMemory } from "../devices/devices.js";
import { listPins } from "../devices/pins.js";
import { agentProblem } from "../agents/agents.js";
import { agentsReady } from "../agents/detect.js";
import { workerEngineName } from "../engines/followers.js";
import { ACP_ENGINE_NAMES, acpEngineName } from "../engines/acp-engines.js";
import { openSource, requireRunnable } from "../runs/runs.js";
import { readSettings } from "../settings/settings.js";
import { closeAcpWorkers, isAcpWorker, launchAcpWorker, settleLostAcpWorkers, steerAcpWorker, stopAcpWorker } from "./acp-workers.js";
import { placeWorker, type PlaceDevice, type PlaceInput, type Placement } from "./place.js";
import { nextWorkerStatus, type RunFact } from "./status.js";
import { followWorkerTranscript, forgetTranscript, type TranscriptRun } from "./transcript.js";
import {
  FINISHED_WORKER_STATUSES,
  listWatchedWorkerIds,
  ownedWorker,
  readWorker,
  remember,
  requireCapability,
  rerunWorker,
  settleWorker,
  startWorker,
  steerWorker,
  stopWorker,
} from "./workers.js";

export const WORKER_RUN_ENGINES: Readonly<Record<string, LaunchEngine>> = {
  claude: "claude-code",
  "claude-code": "claude-code",
  codex: "codex",
  cursor: "cursor",
};

export const WORKER_LAUNCHERS: readonly string[] = [...Object.keys(WORKER_RUN_ENGINES), ...ACP_ENGINE_NAMES];

const LIVE_CAPABILITIES: Worker["capabilities"] = ["steer", "stop", "rerun", "terminal"];
const ENDED_CAPABILITIES: Worker["capabilities"] = ["rerun"];
const PROGRESS_MAX = 2000;
const FOLLOW_UP_FILE = ".follow_up";
const WATCH_INTERVAL_MS = 2_000;
const STOP_POLL_MS = 100;
const TERMINAL_GONE = "the worker's terminal is gone";
const HOME_FOLDER = "~";
const LAUNCH_KINDS: ReadonlySet<Worker["kind"]> = new Set(["terminal", "local-agent"]);
const BYTES_PER_GIB = 1024 ** 3;

export const ENGINE_MEMORY_FLOOR: Readonly<Record<string, number>> = {
  claude: 2 * BYTES_PER_GIB,
  codex: 2 * BYTES_PER_GIB,
  cursor: 2 * BYTES_PER_GIB,
  copilot: 2 * BYTES_PER_GIB,
};

const steerKeys = new WeakMap<DatabaseSync, Map<string, string>>();
const rerunKeys = new WeakMap<DatabaseSync, Map<string, string>>();
const stopping = new WeakMap<DatabaseSync, Set<string>>();
const relaunching = new WeakMap<DatabaseSync, Map<string, Promise<Worker>>>();

export interface LocalCapacity {
  readonly freeMemory: number;
  readonly load: number;
  readonly cores: number;
}

export interface PlaceHost {
  readonly db: DatabaseSync;
  readonly folderExists?: (folder: string) => boolean;
  readonly localCapacity?: () => LocalCapacity;
  readonly runEnv?: NodeJS.ProcessEnv;
}

export interface WorkerHost extends LoopHost, PlaceHost {
  readonly dataDir: string;
  readonly runEnv: NodeJS.ProcessEnv;
  readonly probeCapacity?: CapacityProbe;
}

export interface WorkerPlace {
  readonly device: string;
  readonly folder: string;
  readonly reason?: string;
}

export interface RunProbe {
  readonly exitCode: number | null;
  readonly reopened: boolean;
}

export interface RunView {
  readonly run: RunFact;
  readonly turnEnded: boolean;
}

export interface WorkerWatcher {
  start(): void;
  stop(): Promise<void>;
}

interface OpenRun {
  readonly source: RunsSource;
  readonly target: TmuxTarget;
  readonly id: RunId;
}

export function hasLauncher(engine: string | null | undefined): boolean {
  if (acpEngineName(engine) !== null) return true;
  return engine !== null && engine !== undefined && Object.hasOwn(WORKER_RUN_ENGINES, engine);
}

export function runEngineOf(engine: string | null): LaunchEngine {
  if (engine === null) throw new MethodError("invalid_params", "a launched worker needs an engine");
  const found = Object.hasOwn(WORKER_RUN_ENGINES, engine) ? WORKER_RUN_ENGINES[engine] : undefined;
  if (found === undefined) throw new MethodError("invalid_params", `the engine ${engine} has no launcher yet`);
  return found;
}

export async function startWorkerNow(host: WorkerHost, caller: Caller, params: Params<"worker.start">): Promise<Worker> {
  const launching = launchesOnStart(params);
  const fresh = readWorker(host.db, params.id) === null;
  if (launching && fresh && params.device !== undefined && readDevice(host.db, params.device) === null) {
    throw new MethodError("not_found", `no device ${params.device}`);
  }
  if (launching && fresh) await agentsReady(host);
  const worker = startWorker(host, caller, params);
  if (!launching || !fresh) return worker;
  const settings = readSettings(host.db);
  const folder = params.folder ?? settings.folder ?? HOME_FOLDER;
  await refreshSshCapacity(host.db, host.now, host.probeCapacity ?? sshCapacityProbe(host.dataDir, host.runEnv));
  const placement = placeWorker(placeInputOf(host, worker.bot, folder, params.device ?? null, settings.device, worker.engine));
  if (!placement.placed) {
    const waiting = settleWorker(host, worker.id, {
      status: "needs-input",
      progress: waitingProgressOf(placement),
      placement: placement.reason.slice(0, PROGRESS_MAX),
      folder,
      capabilities: [],
      ...(placement.device === null ? {} : { device: placement.device }),
    });
    host.hub.flush();
    return waiting;
  }
  try {
    return await launchWorker(host, worker.id, { device: placement.device, folder, reason: placement.reason });
  } catch (error) {
    const failed = settleWorker(host, worker.id, { status: "failed", progress: problemOf(error).slice(0, PROGRESS_MAX), capabilities: [] });
    host.hub.flush();
    return failed;
  }
}

export function waitingProgressOf(placement: Extract<Placement, { placed: false }>): string {
  return `${placement.reason}. ${placement.choices.join("; ")}`.slice(0, PROGRESS_MAX);
}

export function placeInputOf(
  host: PlaceHost,
  botId: string,
  folder: string,
  jobDevice: string | null,
  defaultDevice: string | null,
  engine: string | null = null,
): PlaceInput {
  const pins = listPins(host.db);
  const freeMemory = readFreeMemory(host.db);
  const local = localCapacityOf(host);
  return {
    devices: listDevices(host.db).map((device) =>
      placeDeviceOf(host, device, folder, freeMemory.get(device.id) ?? null, agentProblem(host.db, device, engine), local),
    ),
    folder,
    jobDevice,
    workspacePins: pins.filter((pin) => pin.scope === "workspace").map((pin) => ({ folder: pin.target, device: pin.device })),
    botPin: pins.find((pin) => pin.scope === "bot" && pin.target === botId)?.device ?? null,
    botChoice: readBot(host.db, botId)?.device ?? null,
    defaultDevice,
    memoryFloor: ENGINE_MEMORY_FLOOR[workerEngineName(engine) ?? ""] ?? null,
  };
}

function placeDeviceOf(
  host: PlaceHost,
  device: Device,
  folder: string,
  reported: number | null,
  engineProblem: string | null,
  local: LocalCapacity,
): PlaceDevice {
  const primary = device.kind === "primary";
  const online = primary || device.state !== "offline";
  const freeMemory = primary ? local.freeMemory : online ? reported : null;
  const loadPerCore = loadPerCoreOf(device, primary ? local : null);
  const workspace = primary ? folderExists(host, folder) : undefined;
  return {
    id: device.id,
    primary,
    problem: problemWith(device),
    freeMemory,
    name: device.name,
    online,
    engineProblem,
    ...(workspace === undefined ? {} : { workspace }),
    loadPerCore,
  };
}

function loadPerCoreOf(device: Device, local: LocalCapacity | null): number | null {
  const cores = local === null ? device.capacity?.cores : local.cores;
  const load = local === null ? device.capacity?.load : local.load;
  if (cores === undefined || load === undefined || cores <= 0) return null;
  return load / cores;
}

function localCapacityOf(host: PlaceHost): LocalCapacity {
  if (host.localCapacity !== undefined) return host.localCapacity();
  return { freeMemory: freemem(), load: loadavg()[0] ?? 0, cores: cpus().length };
}

function folderExists(host: PlaceHost, folder: string): boolean {
  return (host.folderExists ?? existsSync)(expandHome(folder, homeOf(host)));
}

function homeOf(host: PlaceHost): string {
  const home = host.runEnv?.["HOME"];
  return home === undefined || home === "" ? homedir() : home;
}

function expandHome(folder: string, home: string): string {
  if (folder === "~") return home;
  if (folder.startsWith("~/")) return join(home, folder.slice(2));
  return folder;
}

function problemWith(device: Device): string | null {
  if (device.revoked) return `the device ${device.name} is revoked`;
  if (device.kind !== "primary" && device.kind !== "ssh") return `the device ${device.name} cannot run Workers`;
  return null;
}

export function launchesOnStart(
  params: Pick<Params<"worker.start">, "kind" | "engine" | "status" | "folder" | "device" | "adapter">,
): boolean {
  const asked = params.folder !== undefined || params.device !== undefined;
  if (!LAUNCH_KINDS.has(params.kind) || params.status !== undefined || params.adapter !== undefined) {
    if (asked) throw new MethodError("invalid_params", "only a terminal or local-agent worker with no status and no adapter takes a folder or a device");
    return false;
  }
  if (asked && !hasLauncher(params.engine)) runEngineOf(params.engine ?? null);
  return hasLauncher(params.engine);
}

export async function launchWorker(host: WorkerHost, id: string, place: WorkerPlace): Promise<Worker> {
  const worker = readWorker(host.db, id);
  if (worker === null) throw new MethodError("not_found", `no worker ${id}`);
  if (isAcpWorker(worker)) return launchAcpWorker(host, worker, place);
  const engine = runEngineOf(worker.engine);
  const device = requireRunnable(host.db, place.device);
  await agentsReady(host);
  const problem = agentProblem(host.db, device, worker.engine);
  const opened = openSource(device, host.dataDir, host.runEnv);
  const outcome =
    problem !== null
      ? ({ ok: false, reason: problem } as const)
      : await launch(opened.source, opened.place, { engine, folder: place.folder, prompt: worker.prompt, notify: false }, host.now());
  const settled = settleWorker(host, id, {
    device: device.id,
    folder: place.folder,
    stopRequested: false,
    ...(place.reason === undefined ? {} : { placement: place.reason }),
    ...(outcome.ok
      ? { status: "running", progress: null, tmux: `${opened.place.session}:${outcome.id}`, capabilities: LIVE_CAPABILITIES }
      : { status: "failed", progress: outcome.reason.slice(0, PROGRESS_MAX), tmux: null, capabilities: ENDED_CAPABILITIES }),
  });
  host.hub.flush();
  return settled;
}

export function runFactOf(run: { readonly state: RunState; readonly live: boolean } | null, probe: RunProbe): RunView {
  if (run === null) return { run: "gone", turnEnded: false };
  if (run.state === "stopped") return { run: "stopped", turnEnded: false };
  if (probe.exitCode !== null) return { run: probe.exitCode === 0 ? "succeeded" : "failed", turnEnded: false };
  if (run.live) return { run: "running", turnEnded: run.state !== "running" && !probe.reopened };
  return { run: run.state === "interrupted" ? "interrupted" : "gone", turnEnded: false };
}

export function parseRunProbe(stdout: string): RunProbe {
  const lines = stdout.split("\n").map((line) => line.trim());
  const exit = lines.find((line) => line.startsWith("exit "));
  return { exitCode: exit === undefined ? null : exitCodeOf(exit.slice(5)), reopened: lines.includes("reopened") };
}

export async function readRunFact(host: WorkerHost, worker: Worker): Promise<RunView | null> {
  try {
    const run = openRun(host, worker);
    if (run === null) return null;
    const record = await run.source.find(run.id);
    if (record === null) return runFactOf(null, { exitCode: null, reopened: false });
    const probed = await run.source.exec("sh -s", probeScript(record.dir));
    if (!probed.ok) return null;
    return runFactOf(record.summary, parseRunProbe(probed.stdout));
  } catch {
    return null;
  }
}

export async function checkWorker(host: WorkerHost, id: string, followUp = false): Promise<Worker | null> {
  const seen = readWorker(host.db, id);
  if (seen === null || seen.tmux === null) return seen;
  const view = await readRunFact(host, seen);
  const worker = readWorker(host.db, id);
  if (worker === null || view === null || worker.tmux !== seen.tmux) return worker;
  const status = nextWorkerStatus({
    status: worker.status,
    stopRequested: worker.stopRequested,
    run: view.run,
    turnEnded: view.turnEnded,
    followUp,
  });
  const settled = settleWorker(host, id, {
    ...(status === null ? {} : { status }),
    ...(view.run === "running" ? {} : { capabilities: ENDED_CAPABILITIES }),
  });
  if (settled.updatedAt !== worker.updatedAt) host.hub.flush();
  return settled;
}

export async function steerWorkerNow(host: WorkerHost, caller: Caller, params: Params<"worker.steer">): Promise<void> {
  const worker = ownedWorker(host.db, caller, params.id);
  if (isAcpWorker(worker) && worker.device !== null) {
    steerAcpWorker(host, caller, params);
    return;
  }
  if (worker.tmux === null) {
    steerWorker(host, caller, params);
    return;
  }
  if (steerKeys.get(host.db)?.get(params.key) === params.id) return;
  requireCapability(worker, "steer");
  const run = openRun(host, worker);
  if (run === null) throw new MethodError("unavailable", TERMINAL_GONE);
  await markFollowUp(run);
  if (!(await typeInto(run, params.text))) throw new MethodError("unavailable", TERMINAL_GONE);
  remember(steerKeys, host.db, params.key, params.id);
  await checkWorker(host, worker.id, true);
}

export function stopWorkerNow(host: WorkerHost, caller: Caller, params: Params<"worker.stop">): void {
  const current = ownedWorker(host.db, caller, params.id);
  if (isAcpWorker(current) && current.device !== null) {
    stopAcpWorker(host, caller, params);
    return;
  }
  stopWorker(host, caller, params);
  const worker = readWorker(host.db, params.id);
  if (worker !== null && worker.tmux !== null && worker.stopRequested) beginStop(host, worker.id);
}

export function rerunWorkerNow(host: WorkerHost, caller: Caller, params: Params<"worker.rerun">): Worker | Promise<Worker> {
  const worker = ownedWorker(host.db, caller, params.id);
  const place = placeOf(worker);
  if (place === null) return rerunWorker(host, caller, params);
  const remembered = rerunKeys.get(host.db)?.get(params.key);
  if (remembered !== undefined) return ownedWorker(host.db, caller, remembered);
  requireCapability(worker, "rerun");
  remember(rerunKeys, host.db, params.key, worker.id);
  if (!FINISHED_WORKER_STATUSES.has(worker.status)) return worker;
  return relaunch(host, worker, place);
}

export function createWorkerWatcher(host: WorkerHost, intervalMs = WATCH_INTERVAL_MS): WorkerWatcher {
  let timer: NodeJS.Timeout | null = null;
  let sweep: Promise<void> | null = null;
  const tick = (): void => {
    if (sweep !== null) return;
    sweep = watchAll(host).finally(() => {
      sweep = null;
    });
  };
  return {
    start() {
      if (timer !== null) return;
      settleLostAcpWorkers(host);
      tick();
      timer = setInterval(tick, intervalMs);
      timer.unref();
    },
    async stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
      await sweep;
      await closeAcpWorkers(host.db);
    },
  };
}

export function parseWorkerTarget(tmux: string): { readonly target: TmuxTarget; readonly id: RunId } | null {
  const [session = "", window = "", ...rest] = tmux.split(":");
  const id = parseRunId(window);
  if (id === null || rest.length > 0) return null;
  const target = parseTmuxTarget(tmux, id, session);
  return target === null ? null : { target, id };
}

function openRun(host: WorkerHost, worker: Worker): OpenRun | null {
  if (worker.tmux === null || worker.device === null) return null;
  const parsed = parseWorkerTarget(worker.tmux);
  if (parsed === null) return null;
  const device = requireRunnable(host.db, worker.device);
  return { source: openSource(device, host.dataDir, host.runEnv).source, target: parsed.target, id: parsed.id };
}

function probeScript(dir: string): string {
  return `cd ${remotePath(dir)} 2>/dev/null || exit 0
[ -f exit_code ] && printf 'exit %s\\n' "$(cat exit_code)"
[ -f ${FOLLOW_UP_FILE} ] && ! [ result.md -nt ${FOLLOW_UP_FILE} ] && ! [ .done -nt ${FOLLOW_UP_FILE} ] && echo reopened
exit 0
`;
}

function exitCodeOf(raw: string): number {
  const code = Number(raw.trim());
  return Number.isInteger(code) ? code : 1;
}

function placeOf(worker: Worker): WorkerPlace | null {
  if (!hasLauncher(worker.engine) || worker.device === null || worker.folder === null) return null;
  return { device: worker.device, folder: worker.folder };
}

function relaunch(host: WorkerHost, worker: Worker, place: WorkerPlace): Promise<Worker> {
  const active = relaunching.get(host.db) ?? new Map<string, Promise<Worker>>();
  relaunching.set(host.db, active);
  const pending = active.get(worker.id);
  if (pending !== undefined) return pending;
  const next = dropWindow(host, worker)
    .then(() => launchWorker(host, worker.id, place))
    .finally(() => active.delete(worker.id));
  active.set(worker.id, next);
  return next;
}

async function dropWindow(host: WorkerHost, worker: Worker): Promise<void> {
  try {
    const run = openRun(host, worker);
    if (run !== null) await run.source.tmux(["kill-window", "-t", windowArg(run.target)]);
  } catch {
    return;
  }
}

async function watchAll(host: WorkerHost): Promise<void> {
  try {
    await Promise.all(listWatchedWorkerIds(host.db).map((id) => watchOne(host, id)));
  } catch {
    return;
  }
}

async function watchOne(host: WorkerHost, id: string): Promise<void> {
  try {
    const worker = await checkWorker(host, id);
    if (worker === null) return;
    if (worker.stopRequested && worker.capabilities.includes("stop")) beginStop(host, id);
    await followWorkerTranscript(host, worker, () => localRun(host, worker));
    if (!worker.capabilities.includes("terminal")) forgetTranscript(host.db, id);
  } catch {
    return;
  }
}

async function localRun(host: WorkerHost, worker: Worker): Promise<TranscriptRun | null> {
  if (worker.device === null || requireRunnable(host.db, worker.device).kind !== "primary") return null;
  const run = openRun(host, worker);
  if (run === null) return null;
  const record = await run.source.find(run.id);
  return record === null ? null : { id: run.id, startedAt: record.summary.startedAt };
}

function beginStop(host: WorkerHost, id: string): void {
  const active = stopping.get(host.db) ?? new Set<string>();
  stopping.set(host.db, active);
  if (active.has(id)) return;
  active.add(id);
  void endRun(host, id).finally(() => active.delete(id));
}

async function endRun(host: WorkerHost, id: string): Promise<void> {
  try {
    const worker = readWorker(host.db, id);
    if (worker === null) return;
    const problem = await closeRun(host, worker).catch((error: unknown) => problemOf(error));
    if (problem !== null) {
      settleWorker(host, id, { progress: problem.slice(0, PROGRESS_MAX) });
      host.hub.flush();
    }
    await checkWorker(host, id);
  } catch {
    return;
  }
}

async function closeRun(host: WorkerHost, worker: Worker): Promise<string | null> {
  const run = openRun(host, worker);
  if (run === null) return null;
  const record = await run.source.find(run.id);
  if (record === null || !record.summary.live) return null;
  await run.source.markStopped(record);
  await run.source.tmux(["send-keys", "-t", windowArg(run.target), "C-c"]);
  if (await windowClosed(run, STOP_GRACE_MS)) return null;
  await run.source.tmux(["kill-window", "-t", windowArg(run.target)]);
  return (await isWindowAlive(run.source.tmux, run.target)) ? "Maru could not close the worker's terminal." : null;
}

async function windowClosed(run: OpenRun, graceMs: number): Promise<boolean> {
  const deadline = Date.now() + graceMs;
  for (;;) {
    if (!(await isWindowAlive(run.source.tmux, run.target))) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
  }
}

function problemOf(error: unknown): string {
  return error instanceof Error ? error.message : "Maru could not reach the worker's device.";
}

async function markFollowUp(run: OpenRun): Promise<void> {
  try {
    const record = await run.source.find(run.id);
    if (record !== null) await run.source.exec(`date > ${remotePath(posix.join(record.dir, FOLLOW_UP_FILE))}`);
  } catch {
    return;
  }
}

async function typeInto(run: OpenRun, text: string): Promise<boolean> {
  const window = windowArg(run.target);
  const typed = await run.source.tmux(["send-keys", "-t", window, "-l", "--", tmuxLiteral(text)]);
  if (!typed.ok) return false;
  return (await run.source.tmux(["send-keys", "-t", window, "Enter"])).ok;
}

export function tmuxLiteral(text: string): string {
  return text.endsWith(";") ? `${text.slice(0, -1)}\\;` : text;
}
