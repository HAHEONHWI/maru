import type { DatabaseSync } from "node:sqlite";
import { MAX_USAGE_ROWS, USAGE_AGENTS, type Device, type Result, type UsageAgent, type UsageAgentName } from "@chaeyn/maru-protocol";
import { listAgents } from "../agents/agents.js";
import type { SshScript } from "../agents/ssh.js";
import { listDevices, readDevice, readPrimary } from "../devices/devices.js";
import { runSshScript } from "../devices/ssh.js";
import { deviceAsks, type DeviceAsks } from "../join/ask.js";
import { READ_TIMEOUT_MS, readAgent, readFailure, systemUsageDeps, type AgentReading, type UsageDeps } from "./read.js";
import { sshUsageDeps } from "./remote.js";
import { DEVICE_OFFLINE, usageTarget, type UsageDevice, type UsageInstall, type UsageSeat } from "./place.js";

type UsageList = Result<"usage.list">;

/** A joined device runs its own CLI, so its answer may take as long as a local read. */
export const JOINED_READ_MS = READ_TIMEOUT_MS + 10_000;
const CANNOT_READ = "that device cannot run a usage read";

export type UsageServices = {
  readonly db: DatabaseSync;
  readonly now: () => Date;
  readonly runEnv: NodeJS.ProcessEnv;
  /** How `usage.list` runs the agent CLIs. Tests pass fakes. The default runs the installed CLIs. */
  readonly usage?: UsageDeps;
  /** Passed to ssh when `ssh` is absent. The daemon always has one. */
  readonly dataDir?: string;
  /** Runs a script on an ssh host. Tests pass a fake, so no real ssh runs. */
  readonly ssh?: SshScript;
  /** The link to joined devices. Tests pass a fake. The default is this database's registry. */
  readonly asks?: Pick<DeviceAsks, "ask" | "online">;
};

/** One seat's reading, before seats of the same account are merged. */
type SeatRow = {
  readonly device: string;
  readonly identity: string | null;
  readonly reading: AgentReading;
  readonly checkedAt: string;
  readonly offline: boolean;
};

type Remembered = { readonly reading: AgentReading; readonly checkedAt: string };

/** The last answer of each joined device and agent, kept in memory so an offline device still shows it. */
const lastReadings = new WeakMap<DatabaseSync, Map<string, Remembered>>();

/**
 * One row per agent and per seat. The primary is read when detection has not run. Otherwise each
 * agent is read on every device where it is installed and not signed out, and seats signed in to
 * the same account are merged into one row that lists their devices.
 */
export async function collectUsage(services: UsageServices): Promise<UsageList> {
  const checkedAt = services.now().toISOString();
  const devices = listDevices(services.db).filter((device) => !device.revoked).map(toUsageDevice);
  const installs = listAgents(services.db).map(toInstall);
  const context: PlaceContext = {
    primaryId: readPrimary(services.db),
    devices,
    installs,
    localName: deviceName(services.db),
    localDeps: services.usage ?? systemUsageDeps(services.runEnv, services.now),
    checkedAt,
  };
  const perAgent = await Promise.all(
    USAGE_AGENTS.map(async (agent) => merge(await readPlaced(agent, services, context)).map((row) => toAgent(agent, row))),
  );
  return { agents: perAgent.flat().slice(0, MAX_USAGE_ROWS), checkedAt };
}

type PlaceContext = {
  readonly primaryId: string | null;
  readonly devices: readonly UsageDevice[];
  readonly installs: readonly UsageInstall[];
  readonly localName: string;
  readonly localDeps: UsageDeps;
  readonly checkedAt: string;
};

async function readPlaced(agent: UsageAgentName, services: UsageServices, context: PlaceContext): Promise<SeatRow[]> {
  const target = usageTarget(agent, context.primaryId, context.devices, context.installs);
  const row = (device: string, reading: AgentReading): SeatRow => ({
    device,
    identity: null,
    reading,
    checkedAt: context.checkedAt,
    offline: false,
  });
  if (target.kind === "local") return [row(context.localName, await readSafely(agent, context.localDeps))];
  if (target.kind === "missing") return [row(context.localName, absent("Not installed"))];
  if (target.kind === "unsigned") return [row(target.device, absent("Not signed in"))];
  const rows = await Promise.all(target.seats.map((seat) => readSeat(agent, seat, services, context)));
  const installed = rows.filter((entry) => entry.reading.unknown !== "Not installed");
  if (installed.length > 0) return installed;
  return [row(target.seats[0]?.name ?? context.localName, absent("Not installed"))];
}

async function readSeat(agent: UsageAgentName, seat: UsageSeat, services: UsageServices, context: PlaceContext): Promise<SeatRow> {
  const base = { device: seat.name, identity: seat.identity, checkedAt: context.checkedAt, offline: false };
  if (seat.kind === "primary") return { ...base, reading: await readSafely(agent, context.localDeps) };
  if (seat.kind === "ssh" && seat.sshAlias !== null && seat.sshAlias.length > 0) {
    const deps = sshUsageDeps(seat.sshAlias, services.ssh ?? sshFrom(services), services.now);
    return { ...base, reading: await readSafely(agent, deps) };
  }
  if (seat.kind === "joined") return readJoined(agent, seat, services, base);
  return { ...base, reading: absent(readFailure(agent, new Error(CANNOT_READ))) };
}

/** Asks a joined device to read its own CLI. Offline answers with the last reading, or "Device offline". */
async function readJoined(
  agent: UsageAgentName,
  seat: UsageSeat,
  services: UsageServices,
  base: Omit<SeatRow, "reading">,
): Promise<SeatRow> {
  const asks = services.asks ?? deviceAsks(services.db);
  let memory = lastReadings.get(services.db);
  if (memory === undefined) {
    memory = new Map();
    lastReadings.set(services.db, memory);
  }
  const key = `${seat.id}\n${agent}`;
  const offline = (): SeatRow => {
    const last = memory.get(key);
    if (last === undefined) return { ...base, reading: absent(DEVICE_OFFLINE), offline: true };
    return { ...base, reading: last.reading, checkedAt: last.checkedAt, offline: true };
  };
  if (!asks.online(seat.id)) return offline();
  try {
    const reading = await asks.ask(seat.id, "usage.read", { agent }, { timeoutMs: JOINED_READ_MS });
    memory.set(key, { reading, checkedAt: base.checkedAt });
    return { ...base, reading };
  } catch (error) {
    if (!asks.online(seat.id)) return offline();
    return { ...base, reading: absent(readFailure(agent, error)) };
  }
}

/**
 * Seats that report the same account are one row, which lists every device. The row keeps the first
 * seat that reported figures, so an offline or failed device does not hide a reading. A seat with no
 * known account is never merged.
 */
function merge(rows: readonly SeatRow[]): Array<SeatRow & { readonly devices: readonly string[] }> {
  const groups = new Map<string, SeatRow[]>();
  const out: SeatRow[][] = [];
  for (const row of rows) {
    const key = row.identity?.trim().toLowerCase() ?? "";
    const group = key.length > 0 ? groups.get(key) : undefined;
    if (group !== undefined) {
      group.push(row);
      continue;
    }
    const next = [row];
    if (key.length > 0) groups.set(key, next);
    out.push(next);
  }
  return out.map((group) => {
    const first = group[0] as SeatRow;
    const best = group.find((row) => row.reading.unknown === null && !row.offline) ?? group.find((row) => !row.offline) ?? first;
    return { ...best, devices: group.map((row) => row.device) };
  });
}

function toAgent(agent: UsageAgentName, row: SeatRow & { readonly devices: readonly string[] }): UsageAgent {
  return {
    agent,
    device: row.device,
    plan: row.reading.plan,
    limits: [...row.reading.limits],
    unknown: row.reading.unknown,
    checkedAt: row.checkedAt,
    ...(row.devices.length > 1 ? { devices: [...row.devices] } : {}),
    ...(row.identity === null ? {} : { account: row.identity }),
    ...(row.offline ? { offline: true } : {}),
  };
}

function sshFrom(services: UsageServices): SshScript {
  return (host, script) => runSshScript(host, services.dataDir ?? "", services.runEnv, script, READ_TIMEOUT_MS);
}

async function readSafely(agent: UsageAgentName, deps: UsageDeps): Promise<AgentReading> {
  try {
    return await readAgent(agent, deps);
  } catch (error) {
    return absent(readFailure(agent, error));
  }
}

function absent(unknown: string): AgentReading {
  return { plan: null, limits: [], unknown };
}

function toUsageDevice(device: Device): UsageDevice {
  return {
    id: device.id,
    name: device.name,
    kind: device.kind,
    sshAlias: device.kind === "ssh" ? device.sshAlias : null,
  };
}

function toInstall(agent: {
  readonly device: string;
  readonly name: string;
  readonly signedIn: boolean | null;
  readonly identity?: string;
}): UsageInstall {
  return { deviceId: agent.device, name: agent.name, signedIn: agent.signedIn, identity: agent.identity ?? null };
}

function deviceName(db: DatabaseSync): string {
  const primary = readPrimary(db);
  return (primary === null ? null : readDevice(db, primary)?.name) ?? "This device";
}
