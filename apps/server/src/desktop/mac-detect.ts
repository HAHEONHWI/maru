import type { AgentReport } from "../agents/agents.js";
import { detectEngine, type Runner, type WorkerEngine } from "../engines/worker.js";

/** Installed CLI probe. This is not a conversation worker. */
const AGENT_DESKTOP: WorkerEngine = {
  name: "agent-desktop",
  label: "agent-desktop",
  bin: "agent-desktop",
  installDirs: [],
  versionArgs: ["--version"],
  signInArgs: null,
  transcript: "none",
  modes: {},
};

export async function detectDesktopAgents(run: Runner): Promise<AgentReport[]> {
  const found = await detectEngine(AGENT_DESKTOP, run);
  if (!found.installed || found.version === null) return [];
  return [{ name: "agent-desktop", version: found.version, signedIn: null }];
}
