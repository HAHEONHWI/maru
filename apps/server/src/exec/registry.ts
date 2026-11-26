import type { DatabaseSync } from "node:sqlite";

/** An interactive command that is running, as the primary knows it. Nothing here is stored. */
export interface LiveExec {
  readonly id: string;
  readonly device: string;
  readonly joined: boolean;
  readonly sshAlias: string | null;
  /** The tmux target of its window, once the device opened it. */
  tmux: string | null;
  /** Everything typed into its terminal. Used only to hide those lines from the output, then dropped. */
  typed: string;
}

/** The most typed characters kept per command. */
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

/** Keeps what the person typed so the output can hide it. A finished command keeps nothing. */
export function noteTyped(db: DatabaseSync, id: string, text: string): void {
  const live = registry(db).get(id);
  if (live !== undefined) live.typed = (live.typed + text).slice(-TYPED_KEEP);
}

export function closeExec(db: DatabaseSync, id: string): void {
  registry(db).delete(id);
}
