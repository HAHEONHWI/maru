import { engineCapabilities, engineModes, launchArgs } from "./worker.js";
import type { WorkerEngine } from "./worker.js";

export function checkEngineContract(engine: WorkerEngine, launchers: readonly string[]): readonly string[] {
  return [...launcherProblems(engine, launchers), ...modeProblems(engine), ...transcriptProblems(engine)];
}

function launcherProblems(engine: WorkerEngine, launchers: readonly string[]): readonly string[] {
  return launchers.includes(engine.name) ? [] : ["no launcher"];
}

function modeProblems(engine: WorkerEngine): readonly string[] {
  const modes = engineModes(engine);
  if (modes.length === 0) return ["no permission mode"];
  return modes.filter((mode) => launchArgs(engine, mode) === null).map((mode) => `no launch arguments for ${mode}`);
}

function transcriptProblems(engine: WorkerEngine): readonly string[] {
  const follows = engineCapabilities(engine).includes("transcript");
  if (engine.transcript === "none" && follows) return ["claims a transcript it cannot follow"];
  if (engine.transcript !== "none" && !follows) return ["has a transcript but no transcript capability"];
  return [];
}
