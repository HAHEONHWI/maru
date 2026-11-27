import type { DatabaseSync } from "node:sqlite";

export interface LiveExec {
  readonly id: string;
  readonly device: string;
  readonly joined: boolean;
  readonly sshAlias: string | null;
  tmux: string | null;
  typed: string;
}

const TYPED_KEEP = 65_536;

const registries = new WeakMap<DatabaseSync, Map<string, LiveExec>>();

function registry(db: DatabaseSync): Map<string, LiveExec> {
  const known = registries.get(db);
  if (known !== undefined) return known;
  const created = new Map<string, LiveExec>();
  registries.set(db, created);
  return created;
}

export function openExec(db: DatabaseSync, entry: Omit<LiveExec, "tmux" | "typed">): LiveExec {
  const live: LiveExec = { ...entry, tmux: null, typed: "" };
  registry(db).set(entry.id, live);
  return live;
}

export function findExec(db: DatabaseSync, id: string): LiveExec | null {
  return registry(db).get(id) ?? null;
}

export function noteTyped(db: DatabaseSync, id: string, text: string): void {
  const live = registry(db).get(id);
  if (live !== undefined) live.typed = (live.typed + text).slice(-TYPED_KEEP);
}

export function closeExec(db: DatabaseSync, id: string): void {
  registry(db).delete(id);
}
