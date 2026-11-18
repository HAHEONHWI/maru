import {
  WORKERS_DIR,
  emptyControlFile,
  enqueueControlRequest,
  isWorkerInScope,
  isWorkerRecordFileName,
  mergeWorkerSources,
  newControlRequestId,
  parseControlFile,
  parseWorkerRecordJson,
  serializeControlFile,
  sessionKeyAgentId,
  workerControlPath,
  workerOwnerAgentId,
  type NativeCronRunWorker,
  type NativeProcessWorker,
  type NativeSubagentWorker,
  type WorkerControlAction,
  type WorkerRecord,
  type WorkerView,
} from '@chaeyn/maru-jobs'
import type { WorkersGap, WorkersListInput, WorkersSnapshot } from '../../shared/jobs'

export type WorkersGateway = {
  request(method: string, params?: unknown): Promise<unknown>
}

export type JobsGateway = WorkersGateway

export type WorkersNativeHints = {
  readonly subagents?: readonly NativeSubagentWorker[]
  readonly sessionKeys?: readonly string[]
}

export type JobsNativeHints = WorkersNativeHints

const MAX_PENDING_CONTROL = 50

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

async function listWorkspaceWorkerFiles(
  gateway: WorkersGateway,
  agentId: string,
  gaps: WorkersGap[],
): Promise<string[]> {
  try {
    const listed = await gateway.request('agents.workspace.list', {
      agentId,
      path: WORKERS_DIR,
      limit: 200,
    })
    if (!isRecord(listed) || !Array.isArray(listed.entries)) return []
    return listed.entries.flatMap((entry) => {
      if (!isRecord(entry)) return []
      const name = asString(entry.name)
      const kind = asString(entry.kind)
      if (!name || kind === 'directory' || !isWorkerRecordFileName(name)) return []
      return [name]
    })
  } catch (error) {
    if (isMissingMethod(error) || isAllowlistError(error)) gaps.push('workspace-list')
    else gaps.push('workspace-list')
    return []
  }
}

async function readWorkspaceWorker(
  gateway: WorkersGateway,
  agentId: string,
  name: string,
  gaps: WorkersGap[],
): Promise<WorkerRecord | null> {
  const path = `${WORKERS_DIR}/${name}`
  try {
    const result = await gateway.request('agents.workspace.get', { agentId, path })
    const file = isRecord(result) && isRecord(result.file) ? result.file : null
    const content = file ? asString(file.content) : null
    if (!content) return null
    const parsed = parseWorkerRecordJson(content)
    return parsed.ok ? parsed.record : null
  } catch (error) {
    if (isAllowlistError(error) || isMissingMethod(error)) {
      if (!gaps.includes('workspace-get')) gaps.push('workspace-get')
    }
    return null
  }
}

async function readFilesFallback(
  gateway: WorkersGateway,
  agentId: string,
  gaps: WorkersGap[],
): Promise<WorkerRecord[]> {
  try {
    const listed = await gateway.request('agents.files.list', { agentId })
    if (!isRecord(listed) || !Array.isArray(listed.files)) return []
    const names = listed.files.flatMap((entry) => {
      const name = isRecord(entry) ? asString(entry.name) : null
      if (
        !name?.startsWith(`${WORKERS_DIR}/`) ||
        !name.endsWith('.json') ||
        name.endsWith('.control.json')
      ) {
        return []
      }
      return [name]
    })
    const records: WorkerRecord[] = []
    for (const name of names) {
      try {
        const result = await gateway.request('agents.files.get', { agentId, name })
        const file =
          isRecord(result) && isRecord(result.file) ? result.file : isRecord(result) ? result : null
        const content = file ? asString(file.content) : null
        if (!content) continue
        const parsed = parseWorkerRecordJson(content)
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

function parseProcessList(
  raw: unknown,
  sessionKey: string,
  agentId: string,
): NativeProcessWorker[] {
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
        agentId: sessionKeyAgentId(sessionKey) ?? agentId,
      },
    ]
  })
}

async function loadProcesses(
  gateway: WorkersGateway,
  agentId: string,
  sessionKeys: readonly string[],
  gaps: WorkersGap[],
): Promise<NativeProcessWorker[]> {
  const out: NativeProcessWorker[] = []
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

/** A run's owner comes from the run itself; `cron.runs` may answer for every agent. */
function parseCronRuns(raw: unknown): NativeCronRunWorker[] {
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
    const agentId = asString(entry.agentId) ?? sessionKeyAgentId(sessionKey ?? undefined)
    return [
      {
        runId,
        jobId,
        name: asString(entry.name) ?? asString(entry.jobName) ?? jobId,
        status,
        startedAt,
        ...(updatedAt ? { updatedAt } : {}),
        ...(agentId ? { agentId } : {}),
        ...(sessionKey ? { sessionKey } : {}),
      },
    ]
  })
}

async function loadCronRuns(
  gateway: WorkersGateway,
  agentId: string,
  gaps: WorkersGap[],
): Promise<NativeCronRunWorker[]> {
  try {
    const raw = await gateway.request('cron.runs', { agentId, scope: 'all', limit: 20 })
    return parseCronRuns(raw)
  } catch (error) {
    if (!gaps.includes('cron-runs')) gaps.push('cron-runs')
    if (isMissingMethod(error)) return []
    return []
  }
}

const dismissed = new Map<string, Set<string>>()

export function dismissWorkerLocally(agentId: string, workerId: string): void {
  const set = dismissed.get(agentId) ?? new Set<string>()
  set.add(workerId)
  dismissed.set(agentId, set)
}

export function dismissJobLocally(agentId: string, jobId: string): void {
  dismissWorkerLocally(agentId, jobId)
}

export function clearDismissedWorkers(): void {
  dismissed.clear()
}

export function clearDismissedJobs(): void {
  clearDismissedWorkers()
}

export async function loadAgentWorkers(
  gateway: WorkersGateway,
  input: WorkersListInput,
  hints: WorkersNativeHints = {},
  nowMs: number = Date.now(),
): Promise<WorkersSnapshot> {
  const gaps: WorkersGap[] = []
  const sessionKey = input.sessionKey ?? `agent:${input.agentId}:main`
  const sessionKeys = Array.from(
    new Set([sessionKey, ...(hints.sessionKeys ?? [])].filter((key) => key.length > 0)),
  )

  const fileNames = await listWorkspaceWorkerFiles(gateway, input.agentId, gaps)
  const fromWorkspace = (
    await Promise.all(
      fileNames.map((name) => readWorkspaceWorker(gateway, input.agentId, name, gaps)),
    )
  ).flatMap((record) => (record ? [record] : []))

  const fromFiles =
    fromWorkspace.length > 0 ? [] : await readFilesFallback(gateway, input.agentId, gaps)
  // A record that names no owner belongs to the bot whose workspace holds it.
  const records = [...fromWorkspace, ...fromFiles].map((record) =>
    workerOwnerAgentId(record) ? record : { ...record, agentId: input.agentId },
  )

  const [processes, cronRuns] = await Promise.all([
    loadProcesses(gateway, input.agentId, sessionKeys, gaps),
    loadCronRuns(gateway, input.agentId, gaps),
  ])

  const subagents = (hints.subagents ?? []).filter(
    (sub) => !sub.agentId || sub.agentId === input.agentId,
  )

  let workers: WorkerView[] = mergeWorkerSources({
    records,
    processes,
    subagents,
    cronRuns,
    nowMs,
  })

  const hidden = dismissed.get(input.agentId)
  if (hidden && hidden.size > 0) {
    workers = workers.filter((worker) => !hidden.has(worker.id))
  }

  workers = workers.filter((worker) =>
    isWorkerInScope(worker, { agentId: input.agentId, sessionKey: input.sessionKey ?? null }),
  )

  return {
    agentId: input.agentId,
    sessionKey: input.sessionKey ?? null,
    workers,
    jobs: workers,
    gaps: Array.from(new Set(gaps)),
    fetchedAt: nowMs,
  }
}

export const loadAgentJobs = loadAgentWorkers

async function writeWorkspaceText(
  gateway: WorkersGateway,
  agentId: string,
  path: string,
  content: string,
): Promise<{ ok: true } | { ok: false; error: string; gap?: WorkersGap }> {
  try {
    await gateway.request('agents.files.set', { agentId, name: path, content })
    return { ok: true }
  } catch (error) {
    if (isAllowlistError(error) || isMissingMethod(error)) {
      return {
        ok: false,
        error:
          'Gateway cannot write worker control files yet (agents.files.set allowlist / workspace write gap).',
        gap: 'control-write',
      }
    }
    return { ok: false, error: errorMessage(error), gap: 'control-write' }
  }
}

async function readControlInbox(
  gateway: WorkersGateway,
  agentId: string,
  workerId: string,
): Promise<ReturnType<typeof emptyControlFile>> {
  const path = workerControlPath(workerId)
  try {
    const result = await gateway.request('agents.workspace.get', { agentId, path })
    const file = isRecord(result) && isRecord(result.file) ? result.file : null
    const content = file ? asString(file.content) : null
    if (!content) return emptyControlFile(workerId)
    const parsed = parseControlFile(JSON.parse(content) as unknown)
    return parsed ?? emptyControlFile(workerId)
  } catch {
    try {
      const result = await gateway.request('agents.files.get', { agentId, name: path })
      const file =
        isRecord(result) && isRecord(result.file) ? result.file : isRecord(result) ? result : null
      const content = file ? asString(file.content) : null
      if (!content) return emptyControlFile(workerId)
      const parsed = parseControlFile(JSON.parse(content) as unknown)
      return parsed ?? emptyControlFile(workerId)
    } catch {
      return emptyControlFile(workerId)
    }
  }
}

export async function enqueueWorkerControl(
  gateway: WorkersGateway,
  input: {
    readonly agentId: string
    readonly worker: WorkerView
    readonly action: WorkerControlAction
    readonly text?: string
  },
): Promise<{ ok: true } | { ok: false; error: string; gap?: WorkersGap }> {
  const { worker } = input
  if (!worker.capabilities.includes(input.action === 'release' ? 'release' : input.action)) {
    return { ok: false, error: `This worker does not support ${input.action}.` }
  }

  const control = worker.control
  if (!control) {
    return { ok: false, error: 'No control channel for this worker.' }
  }

  if (control.kind === 'session') {
    try {
      const message =
        input.action === 'steer'
          ? (input.text ?? '').trim()
          : input.action === 'stop'
            ? '/stop'
            : '/release'
      if (input.action === 'steer' && message === '') {
        return { ok: false, error: 'Steer needs a message.' }
      }
      await gateway.request('sessions_send', {
        key: control.sessionKey,
        message,
        agentId: input.agentId,
      })
      return { ok: true }
    } catch (error) {
      if (isMissingMethod(error)) {
        try {
          await gateway.request('chat.send', {
            sessionKey: control.sessionKey,
            message:
              input.action === 'steer'
                ? (input.text ?? '').trim()
                : input.action === 'stop'
                  ? '/stop'
                  : '/release',
          })
          return { ok: true }
        } catch (inner) {
          return { ok: false, error: errorMessage(inner), gap: 'sessions-send' }
        }
      }
      return { ok: false, error: errorMessage(error), gap: 'sessions-send' }
    }
  }

  if (control.kind === 'file') {
    if (input.action === 'steer' && !(input.text ?? '').trim()) {
      return { ok: false, error: 'Steer needs a message.' }
    }
    const inbox = await readControlInbox(gateway, input.agentId, worker.id)
    const queued = enqueueControlRequest(inbox, {
      version: 1,
      id: newControlRequestId(),
      workerId: worker.id,
      action: input.action,
      ...(input.text ? { text: input.text.trim() } : {}),
      createdAt: new Date().toISOString(),
      status: 'pending',
    })
    // The worker never rewrites requests it has not seen, so dropping the oldest keeps the inbox small.
    const next = { ...queued, pending: queued.pending.slice(-MAX_PENDING_CONTROL) }
    return writeWorkspaceText(
      gateway,
      input.agentId,
      control.path || workerControlPath(worker.id),
      serializeControlFile(next),
    )
  }

  if (control.kind === 'provider') {
    return {
      ok: false,
      error: `Provider control for ${control.provider} is handled by the maru-jobs adapter (remote id ${control.remoteId}).`,
    }
  }

  return { ok: false, error: 'Unknown control channel.' }
}
