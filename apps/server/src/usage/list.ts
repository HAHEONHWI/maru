import type { DatabaseSync } from "node:sqlite";
import type { Params, Result } from "@chaeyn/maru-protocol";
import { collectUsage, type UsageServices } from "./collect.js";

export const USAGE_CACHE_MS = 5 * 60 * 1000;

type UsageList = Result<"usage.list">;
type Held = { readonly at: number; readonly list: Promise<UsageList> };

/** One reading per database, so every client shares it and a CLI runs at most once per five minutes. */
const held = new WeakMap<DatabaseSync, Held>();

export type { UsageServices };

export function listUsage(services: UsageServices, params: Params<"usage.list">): Promise<UsageList> {
  const now = services.now().getTime();
  const last = held.get(services.db);
  if (last !== undefined && params.refresh !== true && now - last.at < USAGE_CACHE_MS) return last.list;
  const list = collectUsage(services);
  held.set(services.db, { at: now, list });
  list.catch(() => held.delete(services.db));
  return list;
}
