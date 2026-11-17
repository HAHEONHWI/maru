/** Orchestrated job record schema (spec 0021). */

export const JOB_RECORD_VERSION = 1 as const;

/** Relative directory under a bot workspace. */
export const JOBS_DIR = "work/jobs";

/** Default stale TTL when a writer stops updating a non-terminal job. */
export const DEFAULT_JOB_STALE_TTL_MS = 15 * 60 * 1000;

/** Done/failed/cancelled records are pruned after this many days (memory cleanup). */
export const DEFAULT_JOB_RETENTION_DAYS = 14;

export const JOB_KINDS = [
  "exec",
  "terminal",
  "subagent",
  "local-agent",
  "cloud-agent",
  "ci",
  "pr",
  "cron",
  "other",
] as const;

export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATUSES = [
  "queued",
  "running",
  "waiting",
  "blocked",
  "done",
  "failed",
  "cancelled",
  "stale",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_SOURCES = ["record", "process", "subagent", "cron"] as const;

export type JobSource = (typeof JOB_SOURCES)[number];

export const TERMINAL_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  "done",
  "failed",
  "cancelled",
]);

export type JobWhere = {
  readonly kind: "gateway" | "node" | "cloud" | "unknown";
  /** Human label: gateway host, node name, or cloud provider id. Never a personal hostname in fixtures. */
  readonly label: string;
};

export type JobLinks = {
  readonly url?: string;
  readonly prUrl?: string;
  readonly logPath?: string;
};

/**
 * Canonical job record written under `work/jobs/<id>.json`.
 * No secrets, tokens, or personal payloads.
 */
export type JobRecord = {
  readonly version: typeof JOB_RECORD_VERSION;
  readonly id: string;
  readonly title: string;
  readonly kind: JobKind;
  readonly where: JobWhere;
  readonly status: JobStatus;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly progress?: string;
  readonly links?: JobLinks;
  readonly parentSessionKey?: string;
  readonly agentId?: string;
  readonly stoppable?: boolean;
  readonly nativeRef?: string;
};

export type JobView = JobRecord & {
  /** Which loader produced this row. Native sources never duplicate a matching record. */
  readonly source: JobSource;
  /** True when status was rewritten to stale by the client TTL rule. */
  readonly stale: boolean;
};

export type NativeProcessJob = {
  readonly processId: string;
  readonly name: string;
  readonly status: "running" | "exited" | "failed" | "unknown";
  readonly startedAt: string;
  readonly updatedAt?: string;
  readonly tail?: string;
  readonly canStop?: boolean;
  readonly sessionKey: string;
  readonly agentId?: string;
  readonly whereLabel?: string;
};

export type NativeSubagentJob = {
  readonly sessionKey: string;
  readonly label: string;
  readonly status: "running" | "done" | "failed" | "unknown";
  readonly startedAt: string;
  readonly updatedAt?: string;
  readonly activity?: string;
  readonly parentSessionKey: string;
  readonly agentId?: string;
};

export type NativeCronRunJob = {
  readonly runId: string;
  readonly jobId: string;
  readonly name: string;
  readonly status: "queued" | "running" | "ok" | "error" | "skipped" | "unknown";
  readonly startedAt: string;
  readonly updatedAt?: string;
  readonly agentId?: string;
  readonly sessionKey?: string;
};

export function jobRecordPath(id: string): string {
  return `${JOBS_DIR}/${id}.json`;
}

export function isJobRecordFileName(name: string): boolean {
  return /^[A-Za-z0-9._-]+\.json$/.test(name) && !name.startsWith("-") && !name.startsWith(".");
}

export function jobIdFromFileName(name: string): string | null {
  if (!isJobRecordFileName(name)) return null;
  return name.slice(0, -".json".length);
}
