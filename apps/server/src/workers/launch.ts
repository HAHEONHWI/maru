import type { Worker } from "@chaeyn/maru-protocol";
import {
  launch,
  parseRunId,
  parseTmuxTarget,
  remotePath,
  type RunEngine,
  type RunId,
  type RunState,
  type RunsSource,
  type TmuxTarget,
} from "@chaeyn/maru-runner";
import type { LoopHost } from "../loop/engine.js";
import { MethodError } from "../protocol/errors.js";
import { openSource, requireRunnable } from "../runs/runs.js";
import { nextWorkerStatus, type RunFact } from "./status.js";
import { readWorker, settleWorker } from "./workers.js";

export const WORKER_RUN_ENGINES: Readonly<Record<string, RunEngine>> = {
  claude: "claude-code",
  "claude-code": "claude-code",
  cursor: "cursor",
};

const LIVE_CAPABILITIES: Worker["capabilities"] = ["steer", "stop", "rerun", "terminal"];
const ENDED_CAPABILITIES: Worker["capabilities"] = ["rerun"];
const PROGRESS_MAX = 2000;
const FOLLOW_UP_FILE = ".follow_up";

export interface WorkerHost extends LoopHost {
  readonly dataDir: string;
  readonly runEnv: NodeJS.ProcessEnv;
}

export interface WorkerPlace {
  readonly device: string;
  readonly folder: string;
}

export interface RunProbe {
  readonly exitCode: number | null;
  readonly reopened: boolean;
}

export interface RunView {
  readonly run: RunFact;
  readonly turnEnded: boolean;
}

interface OpenRun {
  readonly source: RunsSource;
  readonly target: TmuxTarget;
  readonly id: RunId;
}

export function hasLauncher(engine: string | null | undefined): boolean {
  return engine !== null && engine !== undefined && Object.hasOwn(WORKER_RUN_ENGINES, engine);
}

export function runEngineOf(engine: string | null): RunEngine {
  if (engine === null) throw new MethodError("invalid_params", "a launched worker needs an engine");
  const found = Object.hasOwn(WORKER_RUN_ENGINES, engine) ? WORKER_RUN_ENGINES[engine] : undefined;
  if (found === undefined) throw new MethodError("invalid_params", `the engine ${engine} has no launcher yet`);
  return found;
}

export async function launchWorker(host: WorkerHost, id: string, place: WorkerPlace): Promise<Worker> {
  const worker = readWorker(host.db, id);
  if (worker === null) throw new MethodError("not_found", `no worker ${id}`);
  const engine = runEngineOf(worker.engine);
  const device = requireRunnable(host.db, place.device);
  const opened = openSource(device, host.dataDir, host.runEnv);
  const outcome = await launch(
    opened.source,
    opened.place,
    { engine, folder: place.folder, prompt: worker.prompt, notify: false },
    host.now(),
  );
  const settled = settleWorker(host, id, {
    device: device.id,
    folder: place.folder,
    stopRequested: false,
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
  if (settled !== worker) host.hub.flush();
  return settled;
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
