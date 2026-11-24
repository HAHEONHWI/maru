import type { DatabaseSync } from "node:sqlite";
import type { Agent, Device, Params } from "@chaeyn/maru-protocol";
import { appendEvent, withTransaction } from "../db/database.js";
import { int, text, textOrNull, type Row } from "../db/rows.js";
import { readDevice } from "../devices/devices.js";
import { workerEngineName } from "../engines/followers.js";
import { MethodError } from "../protocol/errors.js";

const AGENTS_REF = "agents";
const COLUMNS = "device_id, name, version, signed_in, connected, checked_at, identity";

export interface AgentReport {
  readonly name: string;
  readonly version: string;
  readonly signedIn: boolean | null;
  readonly identity?: string;
}

export function listAgents(db: DatabaseSync, device?: string): Agent[] {
  if (device === undefined) {
    return db.prepare(`SELECT ${COLUMNS} FROM agents ORDER BY device_id, name`).all().map(agentOf);
  }
  return db.prepare(`SELECT ${COLUMNS} FROM agents WHERE device_id = ? ORDER BY name`).all(device).map(agentOf);
}

export function listAgentsFor(db: DatabaseSync, params: Params<"agent.list">): Agent[] {
  if (params.device !== undefined) requireDevice(db, params.device);
  return listAgents(db, params.device);
}

/** `connectNew` stores an agent seen for the first time as connected: the primary's own, and those the primary read on an ssh device. */
export function applyAgentReport(
  db: DatabaseSync,
  device: string,
  report: readonly AgentReport[],
  now: string,
  connectNew = false,
): Agent[] {
  const owner = requireDevice(db, device);
  const reported = new Map(report.map((entry) => [entry.name, entry]));
  return withTransaction(db, () => {
    const before = listAgents(db, device);
    for (const agent of before) {
      if (!reported.has(agent.name)) db.prepare("DELETE FROM agents WHERE device_id = ? AND name = ?").run(device, agent.name);
    }
    for (const entry of reported.values()) {
      db.prepare(
        `INSERT INTO agents (device_id, name, version, signed_in, connected, checked_at, identity) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (device_id, name) DO UPDATE SET
           version = excluded.version, signed_in = excluded.signed_in, checked_at = excluded.checked_at, identity = excluded.identity`,
      ).run(device, entry.name, entry.version, flagOrNull(entry.signedIn), owner.kind === "primary" || connectNew ? 1 : 0, now, identityOf(entry));
    }
    const after = listAgents(db, device);
    if (!sameFacts(before, after)) appendEvent(db, { type: "agent", ref: AGENTS_REF, createdAt: now });
    return after;
  });
}

export function connectAgent(db: DatabaseSync, params: Params<"agent.connect">, now: string): Agent {
  const device = requireDevice(db, params.device);
  if (device.revoked) throw new MethodError("conflict", `device ${params.device} is revoked`);
  return setConnected(db, params.device, params.name, true, now);
}

export function disconnectAgent(db: DatabaseSync, params: Params<"agent.disconnect">, now: string): Agent {
  requireDevice(db, params.device);
  return setConnected(db, params.device, params.name, false, now);
}

export function agentProblem(db: DatabaseSync, device: Device, engine: string | null): string | null {
  // What the primary read on an ssh device may be old, so it never stops a job: the launch itself reports a CLI that is not there.
  if (device.kind === "ssh") return null;
  const name = workerEngineName(engine);
  if (name === null) return null;
  const agent = readAgent(db, device.id, name);
  if (agent === null) return `the agent ${name} is not installed on the device ${device.name}`;
  if (agent.connected) return null;
  return `the agent ${name} is not connected on the device ${device.name}`;
}

function setConnected(db: DatabaseSync, device: string, name: string, connected: boolean, now: string): Agent {
  return withTransaction(db, () => {
    const agent = readAgent(db, device, name);
    if (agent === null) throw new MethodError("not_found", `the device ${device} reported no agent ${name}`);
    if (agent.connected === connected) return agent;
    db.prepare("UPDATE agents SET connected = ? WHERE device_id = ? AND name = ?").run(connected ? 1 : 0, device, name);
    appendEvent(db, { type: "agent", ref: AGENTS_REF, createdAt: now });
    return { ...agent, connected };
  });
}

function readAgent(db: DatabaseSync, device: string, name: string): Agent | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM agents WHERE device_id = ? AND name = ?`).get(device, name);
  return row === undefined ? null : agentOf(row);
}

function requireDevice(db: DatabaseSync, id: string): Device {
  const device = readDevice(db, id);
  if (device === null) throw new MethodError("not_found", `no device ${id}`);
  return device;
}

function agentOf(row: Row): Agent {
  const signedIn = row["signed_in"];
  const identity = textOrNull(row, "identity");
  return {
    device: text(row, "device_id"),
    name: text(row, "name"),
    version: text(row, "version"),
    signedIn: signedIn === null ? null : signedIn === 1,
    connected: int(row, "connected") === 1,
    checkedAt: text(row, "checked_at"),
    ...(identity === null ? {} : { identity }),
  };
}

function flagOrNull(value: boolean | null): number | null {
  if (value === null) return null;
  return value ? 1 : 0;
}

function sameFacts(before: readonly Agent[], after: readonly Agent[]): boolean {
  if (before.length !== after.length) return false;
  return before.every((agent, index) => {
    const next = after[index];
    return (
      next !== undefined &&
      next.name === agent.name &&
      next.version === agent.version &&
      next.signedIn === agent.signedIn &&
      next.connected === agent.connected &&
      (next.identity ?? null) === (agent.identity ?? null)
    );
  });
}

function identityOf(entry: AgentReport): string | null {
  const identity = entry.identity?.trim() ?? "";
  return identity.length > 0 ? identity : null;
}
