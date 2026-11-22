import type { DatabaseSync } from "node:sqlite";
import type { DeviceResult } from "@chaeyn/maru-protocol";
import { withTransaction } from "../db/database.js";
import { deviceAsks } from "../join/ask.js";
import { MethodError } from "../protocol/errors.js";
import type { LoopHost } from "../loop/engine.js";
import { applyRunFact } from "./apply.js";
import type { RunFact } from "./status.js";
import { readWorker } from "./workers.js";

export const EVENT_BATCH = 200;

const pulls = new WeakMap<DatabaseSync, Map<string, Promise<void>>>();

export type WorkerEvent = DeviceResult<"worker.events">["events"][number];

export function applyWorkerEvent(host: LoopHost, event: WorkerEvent): void {
  const worker = readWorker(host.db, event.worker);
  if (worker === null || worker.tmux !== event.tmux) return;
  const run = runFactOf(event.run);
  if (run === null) return;
  applyRunFact(host, event.worker, { run, turnEnded: event.turnEnded });
}

function runFactOf(run: string): RunFact | null {
  switch (run) {
    case "running":
    case "succeeded":
    case "failed":
    case "stopped":
    case "interrupted":
    case "gone":
      return run;
    default:
      return null;
  }
}

export function readWorkerCursor(db: DatabaseSync, device: string): number | null {
  const row = db.prepare("SELECT worker_event FROM device_cursors WHERE device = ?").get(device);
  if (row === undefined) return null;
  return Number(row["worker_event"]);
}

export function storeWorkerCursor(db: DatabaseSync, device: string, workerEvent: number): void {
  db.prepare(
    "INSERT INTO device_cursors (device, worker_event) VALUES (?, ?) ON CONFLICT (device) DO UPDATE SET worker_event = excluded.worker_event",
  ).run(device, workerEvent);
}

export function devicesWithRunningWorker(db: DatabaseSync): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT workers.device_id AS device FROM workers
       JOIN devices ON devices.id = workers.device_id
       WHERE devices.kind = 'joined' AND devices.revoked_at IS NULL
         AND workers.status = 'running' AND workers.tmux_target IS NOT NULL
       ORDER BY workers.device_id`,
    )
    .all();
  return rows.map((row) => String(row["device"]));
}

export function pullWorkerEvents(host: LoopHost, device: string): Promise<void> {
  const active = pulls.get(host.db) ?? new Map<string, Promise<void>>();
  pulls.set(host.db, active);
  const running = active.get(device);
  if (running !== undefined) return running;
  const pull = drainWorkerEvents(host, device).finally(() => active.delete(device));
  active.set(device, pull);
  return pull;
}

async function drainWorkerEvents(host: LoopHost, device: string): Promise<void> {
  const asks = deviceAsks(host.db);
  for (;;) {
    const cursor = readWorkerCursor(host.db, device);
    let events: readonly WorkerEvent[];
    try {
      events = (await asks.ask(device, "worker.events", { after: cursor, limit: EVENT_BATCH })).events;
    } catch (error) {
      if (error instanceof MethodError && error.code === "unavailable") return;
      throw error;
    }
    if (events.length === 0) return;
    for (const event of events) {
      withTransaction(host.db, () => {
        const known = readWorkerCursor(host.db, device);
        if (known !== null && event.id <= known) return;
        applyWorkerEvent(host, event);
        storeWorkerCursor(host.db, device, event.id);
      });
    }
    const last = events[events.length - 1];
    if (last === undefined) return;
    try {
      await asks.ask(device, "worker.events.ack", { through: last.id });
    } catch (error) {
      if (error instanceof MethodError && error.code === "unavailable") return;
      throw error;
    }
    if (events.length < EVENT_BATCH) return;
  }
}
