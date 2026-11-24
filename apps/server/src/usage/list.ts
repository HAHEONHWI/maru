import type { DatabaseSync } from "node:sqlite";
import { USAGE_AGENTS, type Params, type Result, type UsageAgent } from "@chaeyn/maru-protocol";
import { readDevice, readPrimary } from "../devices/devices.js";
import { readAgent, systemUsageDeps, type UsageDeps } from "./read.js";

export const USAGE_CACHE_MS = 5 * 60 * 1000;

type UsageList = Result<"usage.list">;
type Held = { readonly at: number; readonly list: Promise<UsageList> };

/** One reading per database, so every client shares it and a CLI runs at most once per five minutes. */
const held = new WeakMap<DatabaseSync, Held>();

export type UsageServices = {
  readonly db: DatabaseSync;
  readonly now: () => Date;
  readonly runEnv: NodeJS.ProcessEnv;
  readonly usage?: UsageDeps;
};

export function listUsage(services: UsageServices, params: Params<"usage.list">): Promise<UsageList> {
  const now = services.now().getTime();
  const last = held.get(services.db);
  if (last !== undefined && params.refresh !== true && now - last.at < USAGE_CACHE_MS) return last.list;
  const list = readAll(services);
  held.set(services.db, { at: now, list });
  list.catch(() => held.delete(services.db));
  return list;
}

async function readAll(services: UsageServices): Promise<UsageList> {
  const deps = services.usage ?? systemUsageDeps(services.runEnv, services.now);
  const device = deviceName(services.db);
  const agents = await Promise.all(
    USAGE_AGENTS.map(async (agent): Promise<UsageAgent> => {
      const reading = await readAgent(agent, deps);
      return { agent, device, ...reading, limits: [...reading.limits], checkedAt: services.now().toISOString() };
    }),
  );
  return { agents, checkedAt: services.now().toISOString() };
}

function deviceName(db: DatabaseSync): string {
  const primary = readPrimary(db);
  return (primary === null ? null : readDevice(db, primary)?.name) ?? "This device";
}
