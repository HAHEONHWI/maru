import {
  JOBS_DIR,
  isJobRecordFileName,
  mergeJobSources,
  parseJobRecordJson,
  type JobRecord,
  type JobView,
  type NativeCronRunJob,
  type NativeProcessJob,
  type NativeSubagentJob,
} from '@chaeyn/maru-jobs'
import type { JobsGap, JobsListInput, JobsSnapshot } from '../../shared/jobs'

export type JobsGateway = {
  request(method: string, params?: unknown): Promise<unknown>
}

export type JobsNativeHints = {
  readonly subagents?: readonly NativeSubagentJob[]
  readonly sessionKeys?: readonly string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isMissingMethod(error: unknown): boolean {
  return /unknown method|not found|METHOD_NOT_FOUND|invalid method/i.test(errorMessage(error))
}

function isAllowlistError(error: unknown): boolean {
  return /allowlist|not allowed|forbidden|invalid name|outside/i.test(errorMessage(error))
}

async function listWorkspaceJobFiles(
  gateway: JobsGateway,
  agentId: string,
  gaps: JobsGap[],
): Promise<string[]> {
  try {
    const listed = await gateway.request('agents.workspace.list', {
      agentId,
      path: JOBS_DIR,
      limit: 200,
    })
    if (!isRecord(listed) || !Array.isArray(listed.entries)) return []
    return listed.entries.flatMap((entry) => {
      if (!isRecord(entry)) return []
      const name = asString(entry.name)
      const kind = asString(entry.kind)
      if (!name || kind === 'directory' || !isJobRecordFileName(name)) return []
      return [name]
    })
  } catch (error) {
    if (isMissingMethod(error) || isAllowlistError(error)) gaps.push('workspace-list')
    else gaps.push('workspace-list')
    return []
  }
}

async function readWorkspaceJob(
  gateway: JobsGateway,
  agentId: string,
  name: string,
  gaps: JobsGap[],
): Promise<JobRecord | null> {
  const path = `${JOBS_DIR}/${name}`
  try {
    const result = await gateway.request('agents.workspace.get', { agentId, path })
    const file = isRecord(result) && isRecord(result.file) ? result.file : null
    const content = file ? asString(file.content) : null
    if (!content) return null
    const parsed = parseJobRecordJson(content)
    return parsed.ok ? parsed.record : null
  } catch (error) {
    if (isAllowlistError(error) || isMissingMethod(error)) {
      if (!gaps.includes('workspace-get')) gaps.push('workspace-get')
    }
    return null
  }
}

async function readFilesFallback(
  gateway: JobsGateway,
  agentId: string,
  gaps: JobsGap[],
): Promise<JobRecord[]> {
  try {
    const listed = await gateway.request('agents.files.list', { agentId })
    if (!isRecord(listed) || !Array.isArray(listed.files)) return []
    const names = listed.files.flatMap((entry) => {
      const name = isRecord(entry) ? asString(entry.name) : null
      if (!name?.startsWith(`${JOBS_DIR}/`) || !name.endsWith('.json')) return []
      return [name]
    })
    const records: JobRecord[] = []
    for (const name of names) {
      try {
        const result = await gateway.request('agents.files.get', { agentId, name })
        const file =
          isRecord(result) && isRecord(result.file) ? result.file : isRecord(result) ? result : null
        const content = file ? asString(file.content) : null
        if (!content) continue
        const parsed = parseJobRecordJson(content)
        if (parsed.ok) records.push(parsed.record)
      } catch (error) {
        if (isAllowlistError(error) && !gaps.includes('files-allowlist')) {
          gaps.push('files-allowlist')
        }
      }
    }
    return records
  } catch (error) {
    if (isAllowlistError(error) && !gaps.includes('files-allowlist')) gaps.push('files-allowlist')
    return []
  }
}

function parseProcessList(raw: unknown, sessionKey: string, agentId: string): NativeProcessJob[] {
  if (!isRecord(raw) || !Array.isArray(raw.processes)) return []
  return raw.processes.flatMap((entry) => {
    if (!isRecord(entry)) return []
    const processId = asString(entry.processId)
    if (!processId) return []
    const statusRaw = asString(entry.status) ?? 'unknown'
    const status =
      statusRaw === 'running' || statusRaw === 'exited' || statusRaw === 'failed'
        ? statusRaw
        : 'unknown'
    const startedAt =
      asString(entry.startedAt) ??
      (typeof entry.startedAtMs === 'number'
        ? new Date(entry.startedAtMs).toISOString()
        : new Date().toISOString())
    const updatedAt = asString(entry.updatedAt)
    const tail = asString(entry.tail)
    return [
      {
        processId,
        name: asString(entry.name) ?? processId,
        status,
        startedAt,
        ...(updatedAt ? { updatedAt } : {}),
        ...(tail ? { tail } : {}),
        canStop: entry.canStop === true,
        sessionKey,
        agentId,
      },
    ]
  })
}

async function loadProcesses(
  gateway: JobsGateway,
  agentId: string,
  sessionKeys: readonly string[],
  gaps: JobsGap[],
): Promise<NativeProcessJob[]> {
  const out: NativeProcessJob[] = []
  for (const key of sessionKeys) {
    try {
      const raw = await gateway.request('sessions.processes.list', { key, agentId })
      out.push(...parseProcessList(raw, key, agentId))
    } catch (error) {
      if (isMissingMethod(error)) {
        if (!gaps.includes('processes')) gaps.push('processes')
        break
      }
    }
  }
  return out
}

function parseCronRuns(raw: unknown, agentId: string): NativeCronRunJob[] {
  const rows = isRecord(raw)
    ? Array.isArray(raw.runs)
      ? raw.runs
      : Array.isArray(raw.entries)
        ? raw.entries
        : []
    : Array.isArray(raw)
      ? raw
      : []
  return rows.flatMap((entry) => {
    if (!isRecord(entry)) return []
    const runId = asString(entry.runId) ?? asString(entry.id)
    const jobId = asString(entry.jobId) ?? asString(entry.id)
    if (!runId || !jobId) return []
    const statusRaw = asString(entry.status) ?? asString(entry.lastStatus) ?? 'unknown'
    const status =
      statusRaw === 'queued' ||
      statusRaw === 'running' ||
      statusRaw === 'ok' ||
      statusRaw === 'error' ||
      statusRaw === 'skipped'
        ? statusRaw
        : 'unknown'
    const startedAt =
      asString(entry.startedAt) ??
      (typeof entry.startedAtMs === 'number'
        ? new Date(entry.startedAtMs).toISOString()
        : new Date().toISOString())
    const updatedAt = asString(entry.updatedAt)
    const sessionKey = asString(entry.sessionKey)
    return [
      {
        runId,
        jobId,
        name: asString(entry.name) ?? asString(entry.jobName) ?? jobId,
        status,
        startedAt,
        ...(updatedAt ? { updatedAt } : {}),
        agentId,
        ...(sessionKey ? { sessionKey } : {}),
      },
    ]
  })
}

async function loadCronRuns(
  gateway: JobsGateway,
  agentId: string,
  gaps: JobsGap[],
): Promise<NativeCronRunJob[]> {
  try {
    const raw = await gateway.request('cron.runs', { agentId, scope: 'all', limit: 20 })
    return parseCronRuns(raw, agentId)
  } catch (error) {
    if (!gaps.includes('cron-runs')) gaps.push('cron-runs')
    if (isMissingMethod(error)) return []
    return []
  }
}

const dismissed = new Map<string, Set<string>>()

export function dismissJobLocally(agentId: string, jobId: string): void {
  const set = dismissed.get(agentId) ?? new Set<string>()
  set.add(jobId)
  dismissed.set(agentId, set)
}

export function clearDismissedJobs(): void {
  dismissed.clear()
}

export async function loadAgentJobs(
  gateway: JobsGateway,
  input: JobsListInput,
  hints: JobsNativeHints = {},
  nowMs: number = Date.now(),
): Promise<JobsSnapshot> {
  const gaps: JobsGap[] = []
  const sessionKey = input.sessionKey ?? `agent:${input.agentId}:main`
  const sessionKeys = Array.from(
    new Set([sessionKey, ...(hints.sessionKeys ?? [])].filter((key) => key.length > 0)),
  )

  const fileNames = await listWorkspaceJobFiles(gateway, input.agentId, gaps)
  const fromWorkspace = (
    await Promise.all(fileNames.map((name) => readWorkspaceJob(gateway, input.agentId, name, gaps)))
  ).flatMap((record) => (record ? [record] : []))

  const fromFiles =
    fromWorkspace.length > 0 ? [] : await readFilesFallback(gateway, input.agentId, gaps)
  const records = [...fromWorkspace, ...fromFiles]

  const [processes, cronRuns] = await Promise.all([
    loadProcesses(gateway, input.agentId, sessionKeys, gaps),
    loadCronRuns(gateway, input.agentId, gaps),
  ])

  const subagents = (hints.subagents ?? []).filter(
    (sub) => !sub.agentId || sub.agentId === input.agentId,
  )

  let jobs: JobView[] = mergeJobSources({
    records,
    processes,
    subagents,
    cronRuns,
    nowMs,
  })

  const hidden = dismissed.get(input.agentId)
  if (hidden && hidden.size > 0) {
    jobs = jobs.filter((job) => !hidden.has(job.id))
  }

  if (input.sessionKey) {
    jobs = jobs.filter(
      (job) =>
        !job.parentSessionKey ||
        job.parentSessionKey === input.sessionKey ||
        job.agentId === input.agentId,
    )
  }

  return {
    agentId: input.agentId,
    sessionKey: input.sessionKey ?? null,
    jobs,
    gaps: Array.from(new Set(gaps)),
    fetchedAt: nowMs,
  }
}
