import type { DatabaseSync } from "node:sqlite";
import type { Agent } from "@chaeyn/maru-protocol";
import { chatAccountAwaitsSignIn, noteEngineSignedIn } from "../accounts/accounts.js";
import { readPrimary } from "../devices/devices.js";
import { ENGINES, WORKER_ENGINES, detectEngine, engineRunner, readSignInDetail } from "../engines/worker.js";
import type { Runner, WorkerEngine } from "../engines/worker.js";
import { workerEngineName } from "../engines/followers.js";
import { detectDesktopAgents } from "../desktop/mac-detect.js";
import { applyAgentReport, listAgentsFor, type AgentReport } from "./agents.js";
import { seedMacConnection } from "../computer/seed.js";
import type { McpClient } from "../connectors/connectors.js";
import { noteAccountSignedIn } from "../models/refresh.js";
import type { FetchLike } from "../providers/index.js";
import type { SecretStore } from "../secrets/store.js";

export interface DetectHost {
  readonly db: DatabaseSync;
  readonly hub: { flush(): void };
  readonly now: () => Date;
  readonly runEnv: NodeJS.ProcessEnv;
  readonly dataDir?: string;
  readonly secrets?: SecretStore;
  readonly mcp?: McpClient;
  readonly fetch?: FetchLike;
}

const SIGNED_IN: Readonly<Record<"signed-in" | "signed-out" | "unknown", boolean | null>> = {
  "signed-in": true,
  "signed-out": false,
  unknown: null,
};

const running = new WeakMap<DatabaseSync, Promise<Agent[]>>();
const detected = new WeakSet<DatabaseSync>();

export async function detectAgents(run: Runner, platform: NodeJS.Platform = process.platform): Promise<AgentReport[]> {
  const [found, desktop] = await Promise.all([
    Promise.all(WORKER_ENGINES.map((name) => detectAgent(ENGINES[name], run))),
    detectDesktopAgents(run, platform),
  ]);
  return [...found.filter((entry) => entry !== null), ...desktop];
}

export function refreshOwnAgents(host: DetectHost, run: Runner = engineRunner(host.runEnv)): Promise<Agent[]> {
  const current = running.get(host.db);
  if (current !== undefined) return current;
  const next = detectOwn(host, run).finally(() => {
    running.delete(host.db);
  });
  running.set(host.db, next);
  return next;
}

export async function agentsReady(host: DetectHost): Promise<void> {
  const current = running.get(host.db) ?? (detected.has(host.db) ? undefined : refreshOwnAgents(host));
  await current?.catch(() => undefined);
}

export async function recheckMissingAgent(host: DetectHost, engine: string | null | undefined): Promise<void> {
  const name = workerEngineName(engine ?? null);
  const own = readPrimary(host.db);
  if (name === null || own === null) return;
  const current = listAgentsFor(host.db, { device: own }).find((agent) => agent.name === name);
  if (current !== undefined && current.signedIn !== false) return;
  await refreshOwnAgents(host).catch(() => undefined);
}

async function detectOwn(host: DetectHost, run: Runner): Promise<Agent[]> {
  const report = await detectAgents(run);
  detected.add(host.db);
  const own = readPrimary(host.db);
  if (own === null) return [];
  const agents = applyAgentReport(host.db, own, report, host.now().toISOString());
  host.hub.flush();
  await noteChatSignIns(host, agents);
  const { dataDir, secrets, mcp } = host;
  if (dataDir !== undefined && secrets !== undefined && mcp !== undefined) {
    await seedMacConnection({ db: host.db, dataDir, secrets, mcp, now: host.now }, own, agents).catch(() => null);
  }
  return agents;
}

async function noteChatSignIns(host: DetectHost, agents: readonly Agent[]): Promise<void> {
  for (const agent of agents) {
    if (agent.signedIn !== true || !agent.connected || !chatAccountAwaitsSignIn(host.db, agent.name)) continue;
    const id = await noteEngineSignedIn(host.db, agent.name, host.now().toISOString());
    if (id === null) continue;
    host.hub.flush();
    const { secrets, fetch } = host;
    if (secrets !== undefined && fetch !== undefined) noteAccountSignedIn({ db: host.db, secrets, fetch, now: host.now, hub: host.hub }, id);
  }
}

async function detectAgent(engine: WorkerEngine, run: Runner): Promise<AgentReport | null> {
  const found = await detectEngine(engine, run);
  if (!found.installed || found.version === null) return null;
  const reading = await readSignInDetail(engine, run);
  return {
    name: engine.name,
    version: found.version,
    signedIn: SIGNED_IN[reading.state],
    ...(reading.identity === null ? {} : { identity: reading.identity }),
  };
}
