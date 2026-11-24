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
export { acpEngine, acpPermissionChoice, startAcpWorker } from "./acp.js";
export type { AcpEngineConfig, AcpRowsListener, AcpTurn, AcpWorker, AcpWorkerOptions } from "./acp.js";
export { followClaude } from "./claude-transcript.js";
export { followCodex } from "./codex-transcript.js";
export { transcriptFollower, transcriptPlace, workerEngineName } from "./followers.js";
export type { TranscriptPlace } from "./followers.js";
export { rowChanges, storedRow } from "./rows.js";
export type { RowChange, StoredRow } from "./rows.js";
export { EMPTY_TRANSCRIPT, clip, followLines, splitLines } from "./transcript.js";
export type {
  TranscriptFollower,
  TranscriptLineChange,
  TranscriptLineDelta,
  TranscriptLines,
  TranscriptRow,
  TranscriptState,
} from "./transcript.js";
export { ENGINES, WORKER_ENGINES, detectEngine, engineCapabilities, engineRunner, engineModes, launchArgs, parseVersion, readSignIn } from "./worker.js";
export type { Runner, WorkerEngine, WorkerEngineName } from "./worker.js";
export { checkEngineContract } from "./contract.js";

export const AGENT_WIRE_ENGINES = ["claude"] as const;
