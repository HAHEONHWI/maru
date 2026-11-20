/**
 * Engines of the `agent` wire. Codex is not one of them (spec 0027 §2.2).
 */
export {
  CLAUDE_ADAPTER_PACKAGE,
  CLAUDE_ADAPTER_VERSION,
  CLAUDE_ENGINE,
  CLAUDE_IDLE_MS,
  CLAUDE_SESSION_OPTIONS,
  claudeDoctorDetail,
  claudeSessionFields,
  detectClaudeCli,
  readClaudeSignIn,
} from "./claude.js";
export type { ClaudeCli, ClaudeSignIn } from "./claude.js";
export { ENGINES, WORKER_ENGINES, detectEngine, engineCapabilities, engineModes, launchArgs, parseVersion, readSignIn } from "./worker.js";
export type { Runner, WorkerEngine, WorkerEngineName } from "./worker.js";
export { checkEngineContract } from "./contract.js";

export const AGENT_WIRE_ENGINES = ["claude"] as const;
