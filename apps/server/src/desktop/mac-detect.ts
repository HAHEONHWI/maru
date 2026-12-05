import type { AgentReport } from "../agents/agents.js";
import { detectEngine, type Runner, type WorkerEngine } from "../engines/worker.js";
import { cuaDriverRoute, type CuaDriverSource } from "./cua-bundled.js";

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

export async function detectDesktopAgents(
  run: Runner,
  platform: NodeJS.Platform = process.platform,
  cuaSource: () => Promise<CuaDriverSource> = cuaDriverRoute.source,
): Promise<AgentReport[]> {
  const reports: AgentReport[] = [];
  const engines = platform === "darwin" ? [await cuaEngine(cuaSource), ASIDE] : [ASIDE];
  for (const engine of engines) {
    const found = await detectEngine(engine, run);
    if (!found.installed || found.version === null) continue;
    reports.push({ name: engine.name, version: found.version, signedIn: null });
  }
  return reports;
}

async function cuaEngine(cuaSource: () => Promise<CuaDriverSource>): Promise<WorkerEngine> {
  const source = await cuaSource();
  return source.kind === "bundled" ? { ...CUA_DRIVER, bin: source.path } : CUA_DRIVER;
}
