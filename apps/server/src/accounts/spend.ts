import type { DatabaseSync } from "node:sqlite";
import type { SdkUsage } from "../engines/claude-sdk-events.js";

export type AccountSpend = {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly costUsd: number;
  readonly runs: number;
};

const stores = new WeakMap<DatabaseSync, Map<string, AccountSpend>>();

export function recordSpend(db: DatabaseSync, accountId: string, usage: SdkUsage): AccountSpend {
  const accounts = stores.get(db) ?? new Map<string, AccountSpend>();
  stores.set(db, accounts);
  const before = accounts.get(accountId) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, runs: 0 };
  const after: AccountSpend = {
    input: before.input + usage.input,
    output: before.output + usage.output,
    cacheRead: before.cacheRead + usage.cacheRead,
    cacheWrite: before.cacheWrite + usage.cacheWrite,
    costUsd: before.costUsd + usage.costUsd,
    runs: before.runs + 1,
  };
  accounts.set(accountId, after);
  return after;
}

export function readSpend(db: DatabaseSync, accountId: string): AccountSpend | null {
  return stores.get(db)?.get(accountId) ?? null;
}

export function costDelta(previous: number | null, reported: number): number {
  if (previous === null) return reported;
  return reported > previous ? reported - previous : 0;
}
