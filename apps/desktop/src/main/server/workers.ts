import { randomUUID } from 'node:crypto'
import { engineName } from '@chaeyn/maru-protocol'
import type {
  Account,
  Device,
  EventFrame,
  MethodName,
  Params,
  Result,
  Worker,
} from '@chaeyn/maru-protocol'
import type {
  WorkerAccountOption,
  WorkerCapability,
  WorkerDeviceOption,
  WorkerEngineOption,
  WorkerStartOptions,
  WorkerStatus,
  WorkerTerminalAttachInput,
  WorkerTerminalAttachResult,
  WorkerView,
  WorkersControlResult,
  WorkersSnapshot,
  WorkersStartInput,
  WorkersStartResult,
  WorkersTakeControlResult,
} from '../../shared/jobs'
import {
  createServerWorkerTerminals,
  type ServerWorkerTerminals,
  type WorkerTerminalSink,
} from './worker-terminal'

export type ServerWorkersDeps = {
  call<M extends MethodName>(method: M, params: Params<M>): Promise<Result<M>>
  connected(): boolean
  serverUrl?: () => string | null
  headers?: (url: string) => Record<string, string> | undefined
  log?: (message: string) => void
  newId?: () => string
}

type Target = { agentId: string; workerId: string }

export type ServerWorkers = {
  snapshot(agentId: string, sessionKey: string | null): WorkersSnapshot
  watch(
    agentId: string,
    sessionKey: string | null,
    listener: (snapshot: WorkersSnapshot) => void,
  ): () => void
  apply(frame: EventFrame): void
  resume(): void
  start(input: WorkersStartInput): Promise<WorkersStartResult>
  startOptions(): Promise<WorkerStartOptions>
  steer(input: Target & { text: string }): Promise<WorkersControlResult>
  stop(input: Target): Promise<WorkersControlResult>
  rerun(input: Target): Promise<WorkersControlResult>
  switchAccount(input: Target & { account: string }): Promise<WorkersControlResult>
  dismiss(input: Target): Promise<WorkersControlResult>
  skipExec(execId: string): Promise<WorkersControlResult>
  takeControl(input: Target): Promise<WorkersTakeControlResult>
  release(input: Target): Promise<WorkersControlResult>
  terminalAttach(
    input: WorkerTerminalAttachInput,
    sink: WorkerTerminalSink,
  ): Promise<WorkerTerminalAttachResult>
  terminalInput(sessionId: string, data: string): void
  terminalResize(sessionId: string, cols: number, rows: number): void
  terminalScroll(sessionId: string, lines: number): void
  terminalDetach(sessionId: string): void
  dispose(): void
}

const STATUSES: Record<Worker['status'], WorkerStatus> = {
  queued: 'queued',
  running: 'running',
  waiting: 'waiting',
  blocked: 'blocked',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
  stale: 'stale',
  'needs-input': 'waiting',
}

const CAPABILITIES: Partial<Record<Worker['capabilities'][number], WorkerCapability>> = {
  steer: 'steer',
  stop: 'stop',
  rerun: 'rerun',
}

const WORKER_ENGINES = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'grok', label: 'Grok Build' },
] as const

const ENDED = new Set<Worker['status']>(['done', 'failed', 'cancelled', 'stale'])

function hasLiveTerminal(worker: Worker): boolean {
  return worker.tmux !== null && worker.capabilities.includes('terminal')
}

function awaitsCodexSignIn(worker: Worker, device: Device | undefined): boolean {
  return (
    worker.status === 'needs-input' &&
    worker.engine === 'codex' &&
    worker.tmux === null &&
    worker.capabilities.includes('rerun') &&
    device?.kind === 'primary'
  )
}

function mapCapabilities(worker: Worker): WorkerCapability[] {
  const mapped: WorkerCapability[] = []
  for (const capability of worker.capabilities) {
    const basic = CAPABILITIES[capability]
    if (basic) mapped.push(basic)
  }
  if (hasLiveTerminal(worker)) {
    mapped.push('takeControl', 'release')
  }
  return mapped
}

export function toWorkerView(worker: Worker, devices?: ReadonlyMap<string, Device>): WorkerView {
  const live = !ENDED.has(worker.status)
  const line = live ? (worker.activity ?? worker.progress) : (worker.progress ?? worker.activity)
  const cloud = worker.kind === 'cloud-agent' || worker.kind === 'ci' || worker.kind === 'pr'
  const device = worker.device ? devices?.get(worker.device) : undefined
  const deviceName = device?.name ?? worker.device ?? undefined
  const whereKind = cloud ? 'cloud' : device?.kind === 'ssh' ? 'node' : 'unknown'
  const whereLabel = deviceName ?? 'Maru Server'
  const terminal = hasLiveTerminal(worker)
  return {
    version: 1,
    id: worker.id,
    title: worker.title,
    kind: worker.kind,
    where: { kind: whereKind, label: whereLabel },
    status: STATUSES[worker.status],
    startedAt: worker.startedAt,
    updatedAt: worker.updatedAt,
    ...(line ? { progress: line } : {}),
    instruction: worker.prompt,
    ...(worker.engine ? { engine: engineName(worker.engine) } : {}),
    ...(worker.links ? { links: worker.links } : {}),
    ...(terminal && worker.tmux ? { attach: { kind: 'tmux' as const, target: worker.tmux } } : {}),
    ...(terminal ? { serverTerminal: true } : {}),
    ...(worker.device ? { deviceId: worker.device } : {}),
    ...(deviceName ? { deviceName } : {}),
    ...(worker.placement ? { placement: worker.placement } : {}),
    ...(awaitsCodexSignIn(worker, device) ? { codexSignIn: true } : {}),
    ...(worker.transcript ? { transcriptConversation: worker.transcript } : {}),
    ...(worker.account ? { account: worker.account } : {}),
    ...(worker.model ? { model: worker.model } : {}),
    agentId: worker.bot,
    source: 'record',
    stale: worker.status === 'stale',
    capabilities: mapCapabilities(worker),
    seen: worker.seen,
    stopRequested: worker.stopRequested,
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failure(error: unknown): WorkersControlResult {
  return { ok: false, error: errorText(error) }
}

function titleFromPrompt(prompt: string): string {
  const first = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  return (first ?? prompt.trim()).slice(0, 80)
}

function runnableDevices(devices: ReadonlyMap<string, Device>): WorkerDeviceOption[] {
  return [...devices.values()]
    .filter((device) => !device.revoked && (device.kind === 'primary' || device.kind === 'ssh'))
    .sort((a, b) => Number(b.kind === 'primary') - Number(a.kind === 'primary'))
    .map((device) => ({
      id: device.id,
      name: device.name,
      kind: device.kind as 'primary' | 'ssh',
    }))
}

function claudeAccounts(accounts: readonly Account[]): WorkerAccountOption[] {
  return accounts
    .filter((account) => account.kind === 'subscription' && account.engine === 'claude')
    .map((account) => ({
      id: account.id,
      label: account.label,
      signedIn: account.status === 'signed-in' || account.status === 'usage-limit-reached',
    }))
}

function engineOptionsFromAccounts(accounts: readonly Account[]): WorkerEngineOption[] {
  return WORKER_ENGINES.map((engine) => {
    const subs = accounts.filter(
      (account): account is Extract<Account, { kind: 'subscription' }> =>
        account.kind === 'subscription' && account.engine === engine.id,
    )
    if (subs.length === 0 || subs.some((account) => account.status === 'signed-in')) {
      return { id: engine.id, label: engine.label, status: 'ready' }
    }
    const detail = subs.find((account) => account.error)?.error ?? null
    const unavailable = detail !== null && /not installed|unavailable|missing/i.test(detail)
    return {
      id: engine.id,
      label: engine.label,
      status: unavailable ? 'unavailable' : 'signed-out',
      reason: detail ?? 'Signed out on Maru Server',
    }
  })
}

export function createServerWorkers(deps: ServerWorkersDeps): ServerWorkers {
  const newId = deps.newId ?? randomUUID
  const rows = new Map<string, Worker>()
  const devices = new Map<string, Device>()
  const loaded = new Set<string>()
  const loading = new Map<string, number>()
  let devicesLoaded = false
  let devicesLoading = false
  let tickets = 0
  const listeners = new Map<string, Set<(snapshot: WorkersSnapshot) => void>>()
  const watched = new Map<(snapshot: WorkersSnapshot) => void, string | null>()

  const snapshot = (agentId: string, sessionKey: string | null): WorkersSnapshot => ({
    agentId,
    sessionKey,
    workers: [...rows.values()]
      .filter((worker) => worker.bot === agentId)
      .map((worker) => toWorkerView(worker, devices)),
    gaps: [],
    fetchedAt: Date.now(),
  })

  const emit = (bot: string) => {
    for (const listener of listeners.get(bot) ?? []) {
      listener(snapshot(bot, watched.get(listener) ?? null))
    }
  }

  const emitAll = () => {
    for (const bot of listeners.keys()) emit(bot)
  }

  const refreshDevices = async (): Promise<void> => {
    if (!deps.connected() || devicesLoading) return
    devicesLoading = true
    try {
      const result = await deps.call('device.list', {})
      devices.clear()
      for (const device of result.devices) devices.set(device.id, device)
      devicesLoaded = true
      emitAll()
    } catch {
      return
    } finally {
      devicesLoading = false
    }
  }

  const load = (bot: string) => {
    if (!deps.connected()) return
    if (!devicesLoaded && !devicesLoading) void refreshDevices()
    tickets += 1
    const ticket = tickets
    loading.set(bot, ticket)
    deps.call('worker.list', { bot }).then(
      (result) => {
        if (loading.get(bot) !== ticket) return
        loading.delete(bot)
        for (const [id, worker] of rows) if (worker.bot === bot) rows.delete(id)
        for (const worker of result.workers) rows.set(worker.id, worker)
        loaded.add(bot)
        emit(bot)
      },
      (error: unknown) => {
        if (loading.get(bot) === ticket) loading.delete(bot)
        deps.log?.(`worker.list for ${bot} failed: ${errorText(error)}`)
      },
    )
  }

  const upsert = (worker: Worker) => {
    rows.set(worker.id, worker)
    emit(worker.bot)
  }

  const control = async (run: () => Promise<unknown>): Promise<WorkersControlResult> => {
    try {
      await run()
      return { ok: true }
    } catch (error) {
      return failure(error)
    }
  }

  const owned = (target: Target): Worker | null => {
    const worker = rows.get(target.workerId)
    return worker && worker.bot === target.agentId ? worker : null
  }

  const act = (
    target: Target,
    run: (worker: Worker) => Promise<unknown>,
  ): Promise<WorkersControlResult> => {
    const worker = owned(target)
    if (!worker) {
      return Promise.resolve({ ok: false, error: 'This Worker is not listed for this bot.' })
    }
    return control(() => run(worker))
  }

  const terminals: ServerWorkerTerminals = createServerWorkerTerminals({
    call: (method, params) => deps.call(method, params),
    serverUrl: () => deps.serverUrl?.() ?? null,
    headers: deps.headers,
    newId,
    log: deps.log,
    canOpen(target) {
      const worker = owned(target)
      if (!worker) return { ok: false, error: 'This Worker is not listed for this bot.' }
      if (!hasLiveTerminal(worker)) {
        return { ok: false, error: 'This Worker has no live terminal.' }
      }
      return { ok: true }
    },
  })

  const resume = () => {
    loaded.clear()
    devicesLoaded = false
    if (listeners.size > 0) void refreshDevices()
    for (const bot of listeners.keys()) load(bot)
  }

  return {
    snapshot,
    watch(agentId, sessionKey, listener) {
      const set = listeners.get(agentId) ?? new Set()
      set.add(listener)
      listeners.set(agentId, set)
      watched.set(listener, sessionKey)
      if (loaded.has(agentId)) listener(snapshot(agentId, sessionKey))
      else if (!loading.has(agentId)) load(agentId)
      return () => {
        set.delete(listener)
        watched.delete(listener)
        if (set.size === 0) listeners.delete(agentId)
      }
    },
    apply(frame) {
      if (frame.event === 'worker') upsert(frame.data)
      else if (frame.event === 'device') {
        devices.set(frame.data.id, frame.data)
        devicesLoaded = true
        emitAll()
      } else if (frame.event === 'reset') resume()
      else if (frame.event === 'bot' && frame.data.change === 'delete') {
        for (const [id, worker] of rows) if (worker.bot === frame.data.id) rows.delete(id)
        loaded.delete(frame.data.id)
      }
    },
    resume,
    async start(input) {
      if (!deps.connected()) return { ok: false, error: 'Maru Server is not connected.' }
      const prompt = input.prompt.trim()
      if (!prompt) return { ok: false, error: 'Enter a prompt for the Worker.' }
      const engine = input.engine.trim()
      if (!engine) return { ok: false, error: 'Choose an engine for the Worker.' }
      const title = input.title?.trim() || titleFromPrompt(prompt)
      const folder = input.folder?.trim()
      const device = input.device?.trim()
      try {
        const created = await deps.call('worker.start', {
          id: newId(),
          bot: input.agentId,
          title,
          kind: 'local-agent',
          prompt,
          engine,
          ...(device ? { device } : {}),
          ...(folder ? { folder } : {}),
          ...(input.account ? { account: input.account } : {}),
        })
        upsert(created)
        return { ok: true, worker: toWorkerView(created, devices) }
      } catch (error) {
        return { ok: false, error: errorText(error) }
      }
    },
    async startOptions() {
      if (!deps.connected()) {
        return {
          devices: runnableDevices(devices),
          engines: WORKER_ENGINES.map((engine) => ({
            id: engine.id,
            label: engine.label,
            status: 'unavailable',
            reason: 'Maru Server is offline',
          })),
          accounts: [],
          defaultDevice: null,
          defaultFolder: null,
        }
      }
      const [deviceList, accountList, serverSettings] = await Promise.all([
        deps.call('device.list', {}).catch(() => null),
        deps.call('account.list', {}).catch(() => null),
        deps.call('settings.get', {}).catch(() => null),
      ])
      if (deviceList) {
        devices.clear()
        for (const device of deviceList.devices) devices.set(device.id, device)
        devicesLoaded = true
        emitAll()
      }
      return {
        devices: runnableDevices(devices),
        engines: engineOptionsFromAccounts(accountList?.accounts ?? []),
        accounts: claudeAccounts(accountList?.accounts ?? []),
        defaultDevice: serverSettings?.device ?? null,
        defaultFolder: serverSettings?.folder ?? null,
      }
    },
    steer: (input) =>
      act(input, (worker) =>
        deps.call('worker.steer', { id: worker.id, key: newId(), text: input.text }),
      ),
    stop: (input) =>
      act(input, (worker) => deps.call('worker.stop', { id: worker.id, key: newId() })),
    rerun: (input) =>
      act(input, async (worker) =>
        upsert(await deps.call('worker.rerun', { id: worker.id, key: newId() })),
      ),
    switchAccount: (input) =>
      act(input, async (worker) =>
        upsert(
          await deps.call('worker.switch', {
            id: worker.id,
            key: newId(),
            account: input.account,
          }),
        ),
      ),
    dismiss: (input) =>
      act(input, async (worker) =>
        upsert(await deps.call('worker.dismiss', { id: worker.id, key: newId() })),
      ),
    skipExec: (execId) =>
      control(() => deps.call('device.exec.skip', { exec: execId, key: newId() })),
    async takeControl(input) {
      const worker = owned(input)
      if (!worker) return { ok: false, error: 'This Worker is not listed for this bot.' }
      if (!hasLiveTerminal(worker) || !worker.tmux) {
        return { ok: false, error: 'This Worker has no live terminal.' }
      }
      const view = toWorkerView(worker, devices)
      return { ok: true, attach: { kind: 'tmux', target: worker.tmux }, where: view.where }
    },
    async release(input) {
      const worker = owned(input)
      if (!worker) return { ok: false, error: 'This Worker is not listed for this bot.' }
      return { ok: true }
    },
    terminalAttach: (input, sink) => terminals.attach(input, sink),
    terminalInput: (sessionId, data) => terminals.input(sessionId, data),
    terminalResize: (sessionId, cols, rows) => terminals.resize(sessionId, cols, rows),
    terminalScroll: (sessionId, lines) => terminals.scroll(sessionId, lines),
    terminalDetach: (sessionId) => terminals.detach(sessionId),
    dispose: () => terminals.detachAll(),
  }
}
