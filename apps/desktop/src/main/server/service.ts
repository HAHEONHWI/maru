import {
  id,
  parse,
  type EventFrame,
  type MethodName,
  type Params,
  type Result,
} from '@chaeyn/maru-protocol'
import {
  maruServerUrlError,
  type MaruServerPairInput,
  type MaruServerPairResult,
  type MaruServerView,
} from '../../shared/connection'
import type { SettingsFile } from '../connection/config'
import {
  connectMaruServer,
  EMPTY_ROSTER,
  MaruServerCallError,
  type MaruServerClient,
  type MaruServerClientOptions,
  type ServerRoster,
} from './client'
import { pairWithServer, type PairInput } from './pair'

export type PairedServer = { url: string; device: string }

type StoredFile = { version: 1; server: PairedServer | null }

export function readPairedServer(file: SettingsFile): PairedServer | null {
  const text = file.read()
  if (text === null) return null
  try {
    const stored = JSON.parse(text) as Partial<StoredFile>
    const server = stored.server
    if (
      typeof server?.url !== 'string' ||
      maruServerUrlError(server.url) !== null ||
      !parse(id, server.device).ok
    ) {
      return null
    }
    return { url: server.url, device: server.device }
  } catch {
    return null
  }
}

function writePairedServer(file: SettingsFile, server: PairedServer | null): void {
  const stored: StoredFile = { version: 1, server }
  file.write(`${JSON.stringify(stored, null, 2)}\n`)
}

export type MaruServerServiceDeps = {
  file: SettingsFile
  identity: { publicKey: string; sign(text: string): string }
  headers: (url: string) => Record<string, string> | undefined
  fetch: PairInput['fetch']
  deviceName: string
  log: (message: string) => void
  client?: Pick<MaruServerClientOptions, 'delay' | 'silenceMs'>
}

export type MaruServerService = {
  view(): MaruServerView
  paired(): PairedServer | null
  roster(): ServerRoster
  pair(input: MaruServerPairInput): Promise<MaruServerPairResult>
  remove(): MaruServerView
  move(url: string): MaruServerPairResult
  wake(): void
  stop(): void
  onView(listener: (view: MaruServerView) => void): () => void
  onRoster(listener: (roster: ServerRoster) => void): () => void
  onEvent(listener: (frame: EventFrame) => void): () => void
  call<M extends MethodName>(
    method: M,
    params: Params<M>,
    answered?: (result: Result<M>) => void,
  ): Promise<Result<M>>
}

export function createMaruServerService(deps: MaruServerServiceDeps): MaruServerService {
  let paired = readPairedServer(deps.file)
  let client: MaruServerClient | null = null
  const viewListeners = new Set<(view: MaruServerView) => void>()
  const rosterListeners = new Set<(roster: ServerRoster) => void>()
  const eventListeners = new Set<(frame: EventFrame) => void>()

  const view = (): MaruServerView => ({
    url: paired?.url ?? null,
    status: client?.status() ?? { kind: 'off' },
  })
  const emitView = () => {
    const next = view()
    for (const listener of viewListeners) listener(next)
  }
  const emitRoster = (roster: ServerRoster) => {
    for (const listener of rosterListeners) listener(roster)
  }

  const disconnect = () => {
    if (!client) return
    client.stop()
    client = null
    emitRoster(EMPTY_ROSTER)
  }

  const connect = (server: PairedServer) => {
    deps.log(`connecting to ${server.url} as device ${server.device.slice(0, 8)}`)
    client = connectMaruServer({
      ...deps.client,
      url: server.url,
      device: server.device,
      sign: deps.identity.sign,
      headers: () => deps.headers(server.url),
      log: deps.log,
      onStatus: (status) => {
        deps.log(`status ${status.kind}${'reason' in status ? `: ${status.reason}` : ''}`)
        emitView()
      },
      onRoster: emitRoster,
      onEvent: (frame) => {
        for (const listener of eventListeners) listener(frame)
      },
    })
    emitView()
  }

  if (paired) connect(paired)

  return {
    view,
    paired: () => paired,
    roster: () => client?.roster() ?? EMPTY_ROSTER,
    async pair(input) {
      const url = input.url.trim()
      const code = input.code.trim()
      const urlError = maruServerUrlError(url)
      if (urlError) return { ok: false, error: urlError }
      if (code === '') return { ok: false, error: 'Enter the pairing code from maru device pair.' }
      const outcome = await pairWithServer({
        url,
        code,
        publicKey: deps.identity.publicKey,
        name: deps.deviceName,
        headers: deps.headers(url),
        fetch: deps.fetch,
      })
      if (!outcome.ok) return outcome
      const next = { url, device: outcome.device }
      try {
        writePairedServer(deps.file, next)
      } catch (error) {
        return {
          ok: false,
          error: `Paired, but the setting could not be saved: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      disconnect()
      paired = next
      connect(next)
      return { ok: true, view: view() }
    },
    move(input) {
      if (!paired) return { ok: false, error: 'Pair a Maru Server first.' }
      const url = input.trim()
      const urlError = maruServerUrlError(url)
      if (urlError) return { ok: false, error: urlError }
      const next = { url, device: paired.device }
      try {
        writePairedServer(deps.file, next)
      } catch (error) {
        return {
          ok: false,
          error: `The new address could not be saved: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      disconnect()
      paired = next
      connect(next)
      return { ok: true, view: view() }
    },
    remove() {
      disconnect()
      paired = null
      writePairedServer(deps.file, null)
      emitView()
      return view()
    },
    wake: () => client?.wake(),
    stop: disconnect,
    onView(listener) {
      viewListeners.add(listener)
      return () => viewListeners.delete(listener)
    },
    onRoster(listener) {
      rosterListeners.add(listener)
      return () => rosterListeners.delete(listener)
    },
    onEvent(listener) {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    call(method, params, answered) {
      if (!client) {
        return Promise.reject(new MaruServerCallError('unavailable', 'No Maru Server is paired'))
      }
      return client.call(method, params, answered)
    },
  }
}
