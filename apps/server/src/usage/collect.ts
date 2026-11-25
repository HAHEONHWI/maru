import type { DatabaseSync } from "node:sqlite";
import { USAGE_AGENTS, type Device, type Result, type UsageAgentName } from "@chaeyn/maru-protocol";
import { listAgents } from "../agents/agents.js";
import type { SshScript } from "../agents/ssh.js";
import { listDevices, readDevice, readPrimary } from "../devices/devices.js";
import { runSshScript } from "../devices/ssh.js";
import { READ_TIMEOUT_MS, readAgent, readFailure, systemUsageDeps, type AgentReading, type UsageDeps } from "./read.js";
import { sshUsageDeps } from "./remote.js";
import { usageTarget, type UsageDevice, type UsageInstall, type UsageSeat } from "./place.js";

type UsageList = Result<"usage.list">;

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
};

/** One row per agent. The primary is read when detection has not run. Otherwise each agent is read where it is installed. */
export async function collectUsage(services: UsageServices): Promise<UsageList> {
  const checkedAt = services.now().toISOString();
  const devices = listDevices(services.db).filter((device) => !device.revoked).map(toUsageDevice);
  const installs = listAgents(services.db).map(toInstall);
  const primaryId = readPrimary(services.db);
  const localName = deviceName(services.db);
  const localDeps = services.usage ?? systemUsageDeps(services.runEnv, services.now);
  const agents = await Promise.all(
    USAGE_AGENTS.map(async (agent) => {
      const placed = await readPlaced(agent, services, { primaryId, devices, installs, localName, localDeps });
      return { agent, device: placed.device, ...placed.reading, limits: [...placed.reading.limits], checkedAt };
    }),
  );
  return { agents, checkedAt };
}

type PlaceContext = {
  readonly primaryId: string | null;
  readonly devices: readonly UsageDevice[];
  readonly installs: readonly UsageInstall[];
  readonly localName: string;
  readonly localDeps: UsageDeps;
};

async function readPlaced(
  agent: UsageAgentName,
  services: UsageServices,
  context: PlaceContext,
): Promise<{ readonly device: string; readonly reading: AgentReading }> {
  const target = usageTarget(agent, context.primaryId, context.devices, context.installs);
  if (target.kind === "local") return { device: context.localName, reading: await readSafely(agent, context.localDeps) };
  if (target.kind === "missing") return { device: context.localName, reading: absent("Not installed") };
  if (target.kind === "unsigned") return { device: target.device, reading: absent("Not signed in") };
  if (target.kind === "unreachable") {
    return { device: target.device, reading: absent(readFailure(agent, new Error("that device cannot run a usage read"))) };
  }
  let last = { device: context.localName, reading: absent("Not installed") };
  for (const seat of target.seats) {
    const reading = await readSafely(agent, depsFor(seat, services, context.localDeps));
    last = { device: seat.name, reading };
    if (reading.unknown !== "Not installed") return last;
  }
  return last;
}

function depsFor(seat: UsageSeat, services: UsageServices, localDeps: UsageDeps): UsageDeps {
  if (seat.kind === "primary") return localDeps;
  if (seat.sshAlias === null || seat.sshAlias.length === 0) {
    return { ...localDeps, locate: () => Promise.reject(new Error("that device cannot run a usage read")) };
  }
  return sshUsageDeps(seat.sshAlias, services.ssh ?? sshFrom(services), services.now);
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

function toInstall(agent: { readonly device: string; readonly name: string; readonly signedIn: boolean | null }): UsageInstall {
  return { deviceId: agent.device, name: agent.name, signedIn: agent.signedIn };
}

function deviceName(db: DatabaseSync): string {
  const primary = readPrimary(db);
  return (primary === null ? null : readDevice(db, primary)?.name) ?? "This device";
}
