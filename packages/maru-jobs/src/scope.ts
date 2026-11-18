import type { WorkerRecord } from "./schema.js";

const SESSION_AGENT_RE = /^agent:([^:]+):/;
const GROUP_SESSION_RE = /^agent:[^:]+:group-/;

/** The agent a Gateway session key belongs to (`agent:<id>:…`). */
export function sessionKeyAgentId(sessionKey: string | undefined): string | null {
  return sessionKey ? (SESSION_AGENT_RE.exec(sessionKey)?.[1] ?? null) : null;
}

function isGroupSession(sessionKey: string | undefined): boolean {
  return sessionKey !== undefined && GROUP_SESSION_RE.test(sessionKey);
}

/** The agent that owns a Worker: the record says so, else the session that started it. */
export function workerOwnerAgentId(worker: WorkerRecord): string | null {
  return (
    worker.agentId ??
    sessionKeyAgentId(worker.parentSessionKey) ??
    (worker.control?.kind === "session" ? sessionKeyAgentId(worker.control.sessionKey) : null)
  );
}

/** Which conversation a Workers list belongs to: a whole bot (no session), one of its chats, or a group thread. */
export type WorkerScope = {
  readonly agentId: string;
  readonly sessionKey?: string | null;
};

/**
 * The one ownership rule every Workers list passes through. A Worker shows
 * only under the bot that owns it. A group thread shows the Workers it started
 * and the bot's own chats leave those out.
 */
export function isWorkerInScope(worker: WorkerRecord, scope: WorkerScope): boolean {
  if (workerOwnerAgentId(worker) !== scope.agentId) return false;
  if (!scope.sessionKey) return true;
  if (isGroupSession(scope.sessionKey)) return worker.parentSessionKey === scope.sessionKey;
  return !isGroupSession(worker.parentSessionKey);
}
