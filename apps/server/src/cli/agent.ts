import { randomUUID } from "node:crypto";
import type { Agent } from "@chaeyn/maru-protocol";
import { detectAgents } from "../agents/detect.js";
import type { AgentReport } from "../agents/agents.js";
import { UsageError } from "../daemon/errors.js";
import { engineRunner } from "../engines/worker.js";
import { callMethod } from "./client.js";
import { deviceIdFor } from "./device-ref.js";

export type AgentArgs =
  | { readonly action: "ls"; readonly device?: string; readonly refresh: boolean }
  | { readonly action: "report" }
  | { readonly action: "connect" | "disconnect"; readonly device: string; readonly name: string };

const LS_USAGE = "usage: maru agent ls [--device <id or name>] [--refresh]";
const DETECT_TIMEOUT_MS = 30_000;

export const AGENT_USAGE = `  agent ls [--device <id or name>] [--refresh]
                                       list the agent CLIs of each device; --refresh looks again, ssh devices too
  agent report                         detect this device's agent CLIs and report them to the primary
  agent connect <device> <name>        enable an agent as a Worker engine on that device
  agent disconnect <device> <name>     stop using an agent as a Worker engine on that device
`;

export function parseAgentArgs(argv: readonly string[]): AgentArgs {
  const [action, ...rest] = argv;
  if (action === "ls") return parseList(rest);
  if (action === "report") {
    if (rest.length > 0) throw new UsageError("usage: maru agent report");
    return { action };
  }
  if (action === "connect" || action === "disconnect") {
    const [device, name, ...extra] = rest;
    if (device === undefined || name === undefined || device.startsWith("-") || name.startsWith("-") || extra.length > 0) {
      throw new UsageError(`usage: maru agent ${action} <device> <name>`);
    }
    return { action, device, name };
  }
  throw new UsageError("usage: maru agent ls | report | connect | disconnect");
}

export async function runAgent(args: AgentArgs, socketPath: string, env?: NodeJS.ProcessEnv): Promise<string> {
  if (args.action === "ls") {
    const device = args.device === undefined ? undefined : await deviceIdFor(socketPath, env, args.device);
    const params = { ...(device === undefined ? {} : { device }), ...(args.refresh ? { refresh: true } : {}) };
    const { agents } = await callMethod(socketPath, "agent.list", params, DETECT_TIMEOUT_MS, env);
    return formatAgents(agents);
  }
  if (args.action === "report") {
    const agents = await detectAgents(engineRunner(env ?? process.env));
    await callMethod(socketPath, "agent.report", { agents }, DETECT_TIMEOUT_MS, env);
    return formatReports(agents);
  }
  const params = { device: args.device, name: args.name, key: randomUUID() };
  if (args.action === "connect") {
    return `connected ${formatAgent(await callMethod(socketPath, "agent.connect", params, undefined, env))}`;
  }
  return `disconnected ${formatAgent(await callMethod(socketPath, "agent.disconnect", params, undefined, env))}`;
}

function parseList(argv: readonly string[]): AgentArgs {
  let device: string | undefined;
  let refresh = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--refresh" && !refresh) {
      refresh = true;
      continue;
    }
    const value = argv[index + 1];
    if (token !== "--device" || device !== undefined || value === undefined || value.startsWith("-")) throw new UsageError(LS_USAGE);
    device = value;
    index += 1;
  }
  return { action: "ls", refresh, ...(device === undefined ? {} : { device }) };
}

function formatAgents(agents: readonly Agent[]): string {
  if (agents.length === 0) return "no agents\n";
  return agents.map(formatAgent).join("");
}

function formatAgent(agent: Agent): string {
  return `${agent.device}  ${agent.name}  ${agent.version}  ${signInOf(agent.signedIn)}  ${connectedOf(agent.connected)}\n`;
}

function formatReports(reports: readonly AgentReport[]): string {
  if (reports.length === 0) return "no agents\n";
  return reports.map((report) => `${report.name}  ${report.version}  ${signInOf(report.signedIn)}\n`).join("");
}

function signInOf(signedIn: boolean | null): string {
  return signedIn === null ? "sign-in unknown" : signedIn ? "signed in" : "signed out";
}

function connectedOf(connected: boolean): string {
  return connected ? "connected" : "not connected";
}
