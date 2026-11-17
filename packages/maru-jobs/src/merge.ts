import {
  DEFAULT_JOB_STALE_TTL_MS,
  TERMINAL_JOB_STATUSES,
  type JobRecord,
  type JobStatus,
  type JobView,
  type NativeCronRunJob,
  type NativeProcessJob,
  type NativeSubagentJob,
} from "./schema.js";

function toIso(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function mapProcessStatus(status: NativeProcessJob["status"]): JobStatus {
  switch (status) {
    case "running":
      return "running";
    case "exited":
      return "done";
    case "failed":
      return "failed";
    default:
      return "waiting";
  }
}

function mapSubagentStatus(status: NativeSubagentJob["status"]): JobStatus {
  switch (status) {
    case "running":
      return "running";
    case "done":
      return "done";
    case "failed":
      return "failed";
    default:
      return "waiting";
  }
}

function mapCronStatus(status: NativeCronRunJob["status"]): JobStatus {
  switch (status) {
    case "queued":
      return "queued";
    case "running":
      return "running";
    case "ok":
      return "done";
    case "error":
      return "failed";
    case "skipped":
      return "cancelled";
    default:
      return "waiting";
  }
}

export function applyStaleStatus(
  record: JobRecord,
  nowMs: number,
  staleTtlMs: number = DEFAULT_JOB_STALE_TTL_MS,
): { record: JobRecord; stale: boolean } {
  if (TERMINAL_JOB_STATUSES.has(record.status) || record.status === "stale") {
    return { record, stale: record.status === "stale" };
  }
  const updatedMs = Date.parse(record.updatedAt);
  if (!Number.isFinite(updatedMs) || nowMs - updatedMs < staleTtlMs) {
    return { record, stale: false };
  }
  return {
    record: {
      ...record,
      status: "stale",
      updatedAt: new Date(nowMs).toISOString(),
      progress: record.progress ?? "No update past stale TTL",
    },
    stale: true,
  };
}

export function jobFromProcess(native: NativeProcessJob): JobRecord {
  const startedAt = toIso(native.startedAt, new Date().toISOString());
  return {
    version: 1,
    id: `process:${native.processId}`,
    title: native.name || native.processId,
    kind: "exec",
    where: {
      kind: "gateway",
      label: native.whereLabel ?? "gateway host",
    },
    status: mapProcessStatus(native.status),
    startedAt,
    updatedAt: toIso(native.updatedAt, startedAt),
    ...(native.tail ? { progress: native.tail.slice(0, 500) } : {}),
    parentSessionKey: native.sessionKey,
    ...(native.agentId ? { agentId: native.agentId } : {}),
    stoppable: native.canStop === true,
    nativeRef: `process:${native.processId}`,
  };
}

export function jobFromSubagent(native: NativeSubagentJob): JobRecord {
  const startedAt = toIso(native.startedAt, new Date().toISOString());
  return {
    version: 1,
    id: `subagent:${native.sessionKey}`,
    title: native.label || native.sessionKey,
    kind: "subagent",
    where: { kind: "gateway", label: "gateway host" },
    status: mapSubagentStatus(native.status),
    startedAt,
    updatedAt: toIso(native.updatedAt, startedAt),
    ...(native.activity ? { progress: native.activity.slice(0, 500) } : {}),
    parentSessionKey: native.parentSessionKey,
    ...(native.agentId ? { agentId: native.agentId } : {}),
    stoppable: native.status === "running",
    nativeRef: `subagent:${native.sessionKey}`,
  };
}

export function jobFromCronRun(native: NativeCronRunJob): JobRecord {
  const startedAt = toIso(native.startedAt, new Date().toISOString());
  return {
    version: 1,
    id: `cron:${native.jobId}:${native.runId}`,
    title: native.name || native.jobId,
    kind: "cron",
    where: { kind: "gateway", label: "gateway host" },
    status: mapCronStatus(native.status),
    startedAt,
    updatedAt: toIso(native.updatedAt, startedAt),
    ...(native.sessionKey ? { parentSessionKey: native.sessionKey } : {}),
    ...(native.agentId ? { agentId: native.agentId } : {}),
    stoppable: false,
    nativeRef: `cron:${native.jobId}:${native.runId}`,
  };
}

function nativeKey(record: JobRecord): string | null {
  return record.nativeRef ?? null;
}

/**
 * Merge skill-written records with native Gateway sources.
 * A written record that carries `nativeRef` (or matching id) suppresses the native duplicate.
 */
export function mergeJobSources(input: {
  readonly records: readonly JobRecord[];
  readonly processes?: readonly NativeProcessJob[];
  readonly subagents?: readonly NativeSubagentJob[];
  readonly cronRuns?: readonly NativeCronRunJob[];
  readonly nowMs?: number;
  readonly staleTtlMs?: number;
}): JobView[] {
  const nowMs = input.nowMs ?? Date.now();
  const staleTtlMs = input.staleTtlMs ?? DEFAULT_JOB_STALE_TTL_MS;
  const claimed = new Set<string>();
  const views: JobView[] = [];

  for (const raw of input.records) {
    const { record, stale } = applyStaleStatus(raw, nowMs, staleTtlMs);
    const key = nativeKey(record);
    if (key) claimed.add(key);
    claimed.add(record.id);
    views.push({ ...record, source: "record", stale });
  }

  for (const native of input.processes ?? []) {
    const record = jobFromProcess(native);
    const key = nativeKey(record);
    if ((key && claimed.has(key)) || claimed.has(record.id)) continue;
    const applied = applyStaleStatus(record, nowMs, staleTtlMs);
    views.push({ ...applied.record, source: "process", stale: applied.stale });
  }

  for (const native of input.subagents ?? []) {
    const record = jobFromSubagent(native);
    const key = nativeKey(record);
    if ((key && claimed.has(key)) || claimed.has(record.id)) continue;
    const applied = applyStaleStatus(record, nowMs, staleTtlMs);
    views.push({ ...applied.record, source: "subagent", stale: applied.stale });
  }

  for (const native of input.cronRuns ?? []) {
    const record = jobFromCronRun(native);
    const key = nativeKey(record);
    if ((key && claimed.has(key)) || claimed.has(record.id)) continue;
    const applied = applyStaleStatus(record, nowMs, staleTtlMs);
    views.push({ ...applied.record, source: "cron", stale: applied.stale });
  }

  return views.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function pickRosterJob(jobs: readonly JobView[]): JobView | null {
  const priority: Record<JobStatus, number> = {
    blocked: 0,
    waiting: 1,
    running: 2,
    queued: 3,
    stale: 4,
    failed: 5,
    cancelled: 6,
    done: 7,
  };
  const active = jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(job.status));
  if (active.length === 0) return null;
  return [...active].sort((a, b) => {
    const byStatus = priority[a.status] - priority[b.status];
    if (byStatus !== 0) return byStatus;
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  })[0] ?? null;
}
