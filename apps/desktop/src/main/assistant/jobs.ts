import {
  WORKERS_DIR,
  controlInboxPath,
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
  workerOwnerAgentId,
  type NativeCronRunWorker,
  type NativeSubagentWorker,
  type WorkerControlAction,
  type WorkerControlFile,
  type WorkerControlRequest,
  type WorkerRecord,
  type WorkerView,
} from '@chaeyn/maru-jobs'
import type { WorkersGap, WorkersListInput, WorkersSnapshot } from '../../shared/jobs'

export type WorkersGateway = {
  request(method: string, params?: unknown): Promise<unknown>
}

export type WorkersNativeHints = {
  readonly subagents?: readonly NativeSubagentWorker[]
}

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

/** A Worker record file as `agents.workspace.list` names it. */
type ListedRecord = {
  name: string
  /** Size and modified time, when the Gateway reports both. Null means "always read it". */
  stamp: string | null
}

function fileStamp(entry: Record<string, unknown>): string | null {
  const { size, updatedAtMs } = entry
  return typeof size === 'number' && typeof updatedAtMs === 'number'
    ? `${String(size)}:${String(updatedAtMs)}`
    : null
}

async function listWorkspaceWorkerFiles(
  gateway: WorkersGateway,
  agentId: string,
  gaps: WorkersGap[],
): Promise<ListedRecord[]> {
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
      return [{ name, stamp: fileStamp(entry) }]
    })
  } catch (error) {
    if (isMissingMethod(error) || isAllowlistError(error)) gaps.push('workspace-list')
    else gaps.push('workspace-list')
    return []
  }
}

type ReadRecord = {
  record: WorkerRecord | null
  /** The stamp of the content that was read. Null when the read failed or carried none. */
  stamp: string | null
}

async function readWorkspaceWorker(
  gateway: WorkersGateway,
  agentId: string,
  name: string,
  gaps: WorkersGap[],
): Promise<ReadRecord> {
  const path = `${WORKERS_DIR}/${name}`
  try {
    const result = await gateway.request('agents.workspace.get', { agentId, path })
    const file = isRecord(result) && isRecord(result.file) ? result.file : null
    const stamp = file ? fileStamp(file) : null
    const content = file ? asString(file.content) : null
    if (!content) return { record: null, stamp }
    const parsed = parseWorkerRecordJson(content)
    return { record: parsed.ok ? parsed.record : null, stamp }
  } catch (error) {
    if (isAllowlistError(error) || isMissingMethod(error)) {
      if (!gaps.includes('workspace-get')) gaps.push('workspace-get')
    }
    return { record: null, stamp: null }
  }
}

type CachedRecord = { stamp: string; record: WorkerRecord | null }

/**
 * Parsed Worker records per Gateway connection and bot, keyed by file name.
 *
 * The Workers lists poll every few seconds for every bot in the sidebar, and each poll used to
 * read every record file again. A record whose size and modified time match the last read is
 * reused, so an idle bot costs one `agents.workspace.list` per poll instead of one read per file.
 * A new connection starts with an empty cache.
 */
const recordCaches = new WeakMap<WorkersGateway, Map<string, Map<string, CachedRecord>>>()

function recordCache(gateway: WorkersGateway, agentId: string): Map<string, CachedRecord> {
  let agents = recordCaches.get(gateway)
  if (!agents) {
    agents = new Map()
    recordCaches.set(gateway, agents)
  }
  let records = agents.get(agentId)
  if (!records) {
    records = new Map()
    agents.set(agentId, records)
  }
  return records
}

async function readWorkspaceWorkers(
  gateway: WorkersGateway,
  agentId: string,
  gaps: WorkersGap[],
): Promise<WorkerRecord[]> {
  const cache = recordCache(gateway, agentId)
  const files = await listWorkspaceWorkerFiles(gateway, agentId, gaps)
  const records = await Promise.all(
    files.map(async ({ name, stamp }) => {
      const cached = cache.get(name)
      if (cached && stamp !== null && cached.stamp === stamp) return cached.record
      const read = await readWorkspaceWorker(gateway, agentId, name, gaps)
      // Keep only content whose own stamp is known, so the next list compares like with like.
      if (read.stamp !== null) cache.set(name, { stamp: read.stamp, record: read.record })
      else cache.delete(name)
      return read.record
    }),
  )
  const listed = new Set(files.map((file) => file.name))
  for (const name of cache.keys()) {
    if (!listed.has(name)) cache.delete(name)
  }
  return records.flatMap((record) => (record ? [record] : []))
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

export function clearDismissedWorkers(): void {
  dismissed.clear()
}

export async function loadAgentWorkers(
  gateway: WorkersGateway,
  input: WorkersListInput,
  hints: WorkersNativeHints = {},
  nowMs: number = Date.now(),
): Promise<WorkersSnapshot> {
  const gaps: WorkersGap[] = []

  const fromWorkspace = await readWorkspaceWorkers(gateway, input.agentId, gaps)

  const fromFiles =
    fromWorkspace.length > 0 ? [] : await readFilesFallback(gateway, input.agentId, gaps)
  // A record that names no owner belongs to the bot whose workspace holds it.
  const records = [...fromWorkspace, ...fromFiles].map((record) =>
    workerOwnerAgentId(record) ? record : { ...record, agentId: input.agentId },
  )

  const cronRuns = await loadCronRuns(gateway, input.agentId, gaps)

  const subagents = (hints.subagents ?? []).filter(
    (sub) => !sub.agentId || sub.agentId === input.agentId,
  )

  let workers: WorkerView[] = mergeWorkerSources({
    records,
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
    gaps: Array.from(new Set(gaps)),
    fetchedAt: nowMs,
  }
}

type ControlResult = { ok: true } | { ok: false; error: string; gap?: WorkersGap }

/** Desktop and the writer both rewrite the inbox; a lost compare-and-swap reads again. */
const CONTROL_WRITE_ATTEMPTS = 3

function errorDetailType(error: unknown): string | null {
  const details = isRecord(error) ? error.details : undefined
  return isRecord(details) ? asString(details.type) : null
}

function isFileConflict(error: unknown): boolean {
  return (
    errorDetailType(error) === 'session_file_conflict' ||
    /changed since it was read/i.test(errorMessage(error))
  )
}

function isFileMissing(error: unknown): boolean {
  return (
    errorDetailType(error) === 'session_file_not_found' ||
    /session file not found/i.test(errorMessage(error))
  )
}

/**
 * Sessions whose file root is the bot workspace. The session that started the
 * Worker exists by definition; the bot's main session is the usual fallback.
 */
function controlSessionKeys(agentId: string, worker: WorkerView): string[] {
  const keys = [worker.parentSessionKey, `agent:${agentId}:main`].filter(
    (key): key is string => typeof key === 'string' && sessionKeyAgentId(key) === agentId,
  )
  return Array.from(new Set(keys))
}

function parseInboxContent(content: string | null, workerId: string): WorkerControlFile {
  if (!content) return emptyControlFile(workerId)
  try {
    return parseControlFile(JSON.parse(content) as unknown) ?? emptyControlFile(workerId)
  } catch {
    return emptyControlFile(workerId)
  }
}

function withRequest(inbox: WorkerControlFile, request: WorkerControlRequest): WorkerControlFile {
  const queued = enqueueControlRequest(inbox, request)
  // The worker never rewrites requests it has not seen, so dropping the oldest keeps the inbox small.
  return { ...queued, pending: queued.pending.slice(-MAX_PENDING_CONTROL) }
}

/**
 * `sessions.files.set` writes an existing file inside a session's workspace
 * with a hash compare-and-swap. The writer creates the inbox when it starts, so
 * any Maru client can append to it through the Gateway. Null means this
 * Gateway offers no session path to the file, so the caller tries another.
 */
async function appendViaSessionFiles(
  gateway: WorkersGateway,
  agentId: string,
  worker: WorkerView,
  path: string,
  request: WorkerControlRequest,
): Promise<ControlResult | null> {
  let failure: unknown = null
  for (const sessionKey of controlSessionKeys(agentId, worker)) {
    for (let attempt = 0; attempt < CONTROL_WRITE_ATTEMPTS; attempt += 1) {
      let hash: string | null
      let inbox: WorkerControlFile
      try {
        const result = await gateway.request('sessions.files.get', { sessionKey, agentId, path })
        const file = isRecord(result) && isRecord(result.file) ? result.file : null
        hash = file ? asString(file.hash) : null
        inbox = parseInboxContent(file ? asString(file.content) : null, worker.id)
      } catch (error) {
        if (isMissingMethod(error)) return null
        if (!isFileMissing(error)) failure = error
        break
      }
      if (!hash) break
      try {
        await gateway.request('sessions.files.set', {
          sessionKey,
          agentId,
          path,
          content: serializeControlFile(withRequest(inbox, request)),
          expectedHash: hash,
        })
        return { ok: true }
      } catch (error) {
        if (isFileConflict(error)) continue
        if (isMissingMethod(error)) return null
        failure = error
        break
      }
    }
  }
  return failure ? { ok: false, error: errorMessage(failure), gap: 'control-write' } : null
}

/** Older Gateways: read through the workspace RPCs, write through `agents.files.set`. */
async function appendViaAgentFiles(
  gateway: WorkersGateway,
  agentId: string,
  workerId: string,
  path: string,
  request: WorkerControlRequest,
): Promise<ControlResult> {
  let content: string | null = null
  try {
    const result = await gateway.request('agents.workspace.get', { agentId, path })
    content = isRecord(result) && isRecord(result.file) ? asString(result.file.content) : null
  } catch {
    content = null
  }
  try {
    await gateway.request('agents.files.set', {
      agentId,
      name: path,
      content: serializeControlFile(withRequest(parseInboxContent(content, workerId), request)),
    })
    return { ok: true }
  } catch {
    return {
      ok: false,
      error:
        'The Gateway cannot reach this Worker’s control inbox. Its writer must create ' +
        `${path} on the Gateway host, and the bot needs a chat session.`,
      gap: 'control-write',
    }
  }
}

/** A Gateway subagent hears follow-ups as chat and stops through session abort. */
async function controlSession(
  gateway: WorkersGateway,
  agentId: string,
  sessionKey: string,
  action: WorkerControlAction,
  text: string,
): Promise<ControlResult> {
  const idempotencyKey = newControlRequestId()
  const attempts: [string, Record<string, unknown>][] =
    action === 'steer'
      ? [
          ['sessions.send', { key: sessionKey, agentId, message: text, idempotencyKey }],
          ['chat.send', { sessionKey, agentId, message: text, idempotencyKey }],
        ]
      : action === 'stop'
        ? [
            // Session-wide abort also cancels the subagent's own children.
            ['sessions.abort', { key: sessionKey, agentId, clearQueued: true }],
            ['chat.abort', { sessionKey, agentId }],
          ]
        : []
  if (attempts.length === 0) {
    return { ok: false, error: `A Gateway session Worker does not support ${action}.` }
  }
  let failure: unknown = null
  for (const [method, params] of attempts) {
    try {
      await gateway.request(method, params)
      return { ok: true }
    } catch (error) {
      failure = error
      if (!isMissingMethod(error)) break
    }
  }
  return { ok: false, error: errorMessage(failure), gap: 'sessions-send' }
}

export async function enqueueWorkerControl(
  gateway: WorkersGateway,
  input: {
    readonly agentId: string
    readonly worker: WorkerView
    readonly action: WorkerControlAction
    readonly text?: string
  },
): Promise<ControlResult> {
  const { worker, action } = input
  if (!worker.capabilities.includes(action)) {
    return { ok: false, error: `This worker does not support ${action}.` }
  }
  const control = worker.control
  if (!control) return { ok: false, error: 'No control channel for this worker.' }
  const text = (input.text ?? '').trim()
  if (action === 'steer' && text === '') return { ok: false, error: 'Steer needs a message.' }

  if (control.kind === 'session') {
    return controlSession(gateway, input.agentId, control.sessionKey, action, text)
  }

  const path = controlInboxPath(worker.id, control)
  if (!path) return { ok: false, error: 'Unknown control channel.' }
  const request: WorkerControlRequest = {
    version: 1,
    id: newControlRequestId(),
    workerId: worker.id,
    action,
    ...(text ? { text } : {}),
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
  return (
    (await appendViaSessionFiles(gateway, input.agentId, worker, path, request)) ??
    appendViaAgentFiles(gateway, input.agentId, worker.id, path, request)
  )
}
