import type { AgentReport } from "../agents/agents.js";
import { detectEngine, type Runner, type WorkerEngine } from "../engines/worker.js";

const CUA_DRIVER: WorkerEngine = {
  name: "cua-driver",
  label: "cua-driver",
  bin: "cua-driver",
  installDirs: [],
  versionArgs: ["--version"],
  signInArgs: null,
  transcript: "none",
  modes: {},
};

const ASIDE: WorkerEngine = {
  name: "aside",
  label: "Aside",
  bin: "aside",
  installDirs: [],
  versionArgs: ["--version"],
  signInArgs: null,
  transcript: "none",
  modes: {},
};

export async function detectDesktopAgents(run: Runner, platform: NodeJS.Platform = process.platform): Promise<AgentReport[]> {
  const reports: AgentReport[] = [];
  for (const engine of platform === "darwin" ? [CUA_DRIVER, ASIDE] : [ASIDE]) {
    const found = await detectEngine(engine, run);
    if (!found.installed || found.version === null) continue;
    reports.push({ name: engine.name, version: found.version, signedIn: null });
  }
  return reports;
}
