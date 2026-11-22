import type { DatabaseSync } from "node:sqlite";
import type { DeviceParams, DeviceResult } from "@chaeyn/maru-protocol";
import { parseWorkerTarget, readSourceRunFact } from "../workers/launch.js";
import { openLocalSource } from "../runs/runs.js";
import type { DeviceRequestHandlers } from "./requests.js";

export const WORKER_WATCH_MS = 5_000;

export type WorkerWatchTimer = (run: () => void, intervalMs: number) => () => void;

export interface WorkerEventDeps {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly runEnv: NodeJS.ProcessEnv;
}

export interface WorkerEventRow {
  readonly id: number;
  readonly worker: string;
  readonly tmux: string;
  readonly time: string;
  readonly run: string;
  readonly turnEnded: boolean;
}

interface DeviceWorkerRow {
  readonly worker: string;
  readonly tmux: string;
  readonly run: string;
  readonly turnEnded: boolean;
}

export interface WorkerWatchOptions extends WorkerEventDeps {
  readonly fail?: (message: string) => void;
  readonly timer?: WorkerWatchTimer;
}

export interface WorkerWatch {
  readonly check: () => void;
  readonly stop: () => void;
}

export function watchWorker(db: DatabaseSync, worker: string, tmux: string): void {
  db.prepare(
    "INSERT INTO device_workers (worker, tmux, run, turn_ended) VALUES (?, ?, 'running', 0) ON CONFLICT (worker) DO UPDATE SET tmux = excluded.tmux, run = excluded.run, turn_ended = excluded.turn_ended",
  ).run(worker, tmux);
}

export function countDeviceWorkers(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS watched FROM device_workers").get();
  return row === undefined ? 0 : Number(row["watched"]);
}

export async function checkDeviceWorkers(deps: WorkerEventDeps, now: Date): Promise<void> {
  const rows = deviceWorkerRows(deps.db);
  if (rows.length === 0) return;
  const source = openLocalSource(deps.dataDir, deps.runEnv).source;
  for (const row of rows) {
    const parsed = parseWorkerTarget(row.tmux);
    if (parsed === null) continue;
    const next = await readSourceRunFact(source, parsed.id).catch(() => null);
    if (next === null) continue;
    if (next.run === row.run && next.turnEnded === row.turnEnded) continue;
    appendWorkerEvent(deps.db, row, next.run, next.turnEnded, now);
    if (next.run === "running") updateDeviceWorker(deps.db, row.worker, next.run, next.turnEnded);
    else forgetDeviceWorker(deps.db, row.worker);
  }
}

export function readWorkerEvents(db: DatabaseSync, after: number | null, limit: number): WorkerEventRow[] {
  const rows = db
    .prepare("SELECT id, worker, tmux, time, run, turn_ended FROM worker_outbox WHERE id > ? ORDER BY id LIMIT ?")
    .all(after ?? 0, limit);
  return rows.map((row) => ({
    id: Number(row["id"]),
    worker: String(row["worker"]),
    tmux: String(row["tmux"]),
    time: String(row["time"]),
    run: String(row["run"]),
    turnEnded: Number(row["turn_ended"]) !== 0,
  }));
}

export function ackWorkerEvents(db: DatabaseSync, through: number): void {
  db.prepare("DELETE FROM worker_outbox WHERE id <= ?").run(through);
}

export function workerEventHandlers(deps: WorkerEventDeps): DeviceRequestHandlers {
  return {
    "worker.events": (params: DeviceParams<"worker.events">): DeviceResult<"worker.events"> => ({
      events: readWorkerEvents(deps.db, params.after, params.limit),
    }),
    "worker.events.ack": (params: DeviceParams<"worker.events.ack">): Record<string, never> => {
      ackWorkerEvents(deps.db, params.through);
      return {};
    },
  };
}

export function startWorkerWatch(options: WorkerWatchOptions): WorkerWatch {
  const check = (): void => {
    checkDeviceWorkers(options, new Date()).catch((error: unknown) => {
      options.fail?.(error instanceof Error ? error.message : "worker watch failed");
    });
  };
  return { check, stop: (options.timer ?? everyInterval)(check, WORKER_WATCH_MS) };
}

function deviceWorkerRows(db: DatabaseSync): DeviceWorkerRow[] {
  const rows = db.prepare("SELECT worker, tmux, run, turn_ended FROM device_workers ORDER BY worker").all();
  return rows.map((row) => ({
    worker: String(row["worker"]),
    tmux: String(row["tmux"]),
    run: String(row["run"]),
    turnEnded: Number(row["turn_ended"]) !== 0,
  }));
}

function appendWorkerEvent(
  db: DatabaseSync,
  row: DeviceWorkerRow,
  run: string,
  turnEnded: boolean,
  now: Date,
): void {
  db.prepare("INSERT INTO worker_outbox (worker, tmux, time, run, turn_ended) VALUES (?, ?, ?, ?, ?)").run(
    row.worker,
    row.tmux,
    now.toISOString(),
    run,
    turnEnded ? 1 : 0,
  );
}

function updateDeviceWorker(db: DatabaseSync, worker: string, run: string, turnEnded: boolean): void {
  db.prepare("UPDATE device_workers SET run = ?, turn_ended = ? WHERE worker = ?").run(run, turnEnded ? 1 : 0, worker);
}

function forgetDeviceWorker(db: DatabaseSync, worker: string): void {
  db.prepare("DELETE FROM device_workers WHERE worker = ?").run(worker);
}

function everyInterval(run: () => void, intervalMs: number): () => void {
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
