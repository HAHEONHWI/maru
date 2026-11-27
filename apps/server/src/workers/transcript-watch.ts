import { watch, type FSWatcher } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

interface Armed {
  readonly path: string;
  readonly watcher: FSWatcher;
}

const watches = new WeakMap<DatabaseSync, Map<string, Armed>>();
const chains = new WeakMap<DatabaseSync, Map<string, Promise<void>>>();

export function serializeFollow(db: DatabaseSync, workerId: string, run: () => Promise<void>): Promise<void> {
  const known = chainMap(db);
  const previous = known.get(workerId) ?? Promise.resolve();
  const next = previous.then(run, run);
  known.set(
    workerId,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

export function armTranscriptWatch(db: DatabaseSync, workerId: string, path: string, run: () => Promise<void>): void {
  const known = watchMap(db);
  const current = known.get(workerId);
  if (current?.path === path) return;
  current?.watcher.close();
  let watcher: FSWatcher;
  try {
    watcher = watch(path, () => {
      void run().catch(() => undefined);
    });
  } catch {
    known.delete(workerId);
    return;
  }
  watcher.on("error", () => {
    watcher.close();
    if (watchMap(db).get(workerId)?.path === path) watchMap(db).delete(workerId);
  });
  known.set(workerId, { path, watcher });
}

export function closeTranscriptWatch(db: DatabaseSync, workerId: string): void {
  const known = watches.get(db);
  const current = known?.get(workerId);
  if (current === undefined) return;
  current.watcher.close();
  known?.delete(workerId);
}

function watchMap(db: DatabaseSync): Map<string, Armed> {
  const known = watches.get(db) ?? new Map<string, Armed>();
  watches.set(db, known);
  return known;
}

function chainMap(db: DatabaseSync): Map<string, Promise<void>> {
  const known = chains.get(db) ?? new Map<string, Promise<void>>();
  chains.set(db, known);
  return known;
}
