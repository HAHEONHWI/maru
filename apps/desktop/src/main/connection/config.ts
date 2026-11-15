import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ConnectionState } from '../../shared/assistant'
import {
  DEFAULT_GATEWAY_URL,
  gatewayUrlError,
  isLoopbackUrl,
  type ConnectionDraft,
  type ConnectionSource,
  type ConnectionView,
  type SaveResult,
} from '../../shared/connection'

/** `source` names where the token came from, or where the URL came from when there is no token. */
export type GatewayConfig = { url: string; token: string | undefined; source: ConnectionSource }

/** The subset of Electron's safeStorage this module uses. */
export type SecretBox = {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string }>
}

export type SettingsFile = {
  read(): string | null
  write(text: string): void
}

/** `sealed` keeps a stored token that could not be decrypted, so saving with "keep" does not erase it. */
type Saved = { url: string; token: string | undefined; sealed?: string }

export type ConnectionConfigDeps = {
  file: SettingsFile
  secrets: SecretBox
  env: Record<string, string | undefined>
  readOpenclawConfig: () => string | null
  log?: (message: string) => void
}

export type ConnectionConfig = {
  current(): GatewayConfig
  view(): ConnectionView
  /** The URL and token a save of this draft would use. A kept token never follows a new URL unless it was saved. */
  draftConfig(draft: ConnectionDraft): { url: string; token: string | undefined }
  save(draft: ConnectionDraft): Promise<SaveResult>
  setStatus(status: ConnectionState): void
  /** Fires after every save, so saving also retries the connection. */
  onConfigChange(listener: () => void): () => void
  /** Fires whenever the renderer-facing view changes. */
  onViewChange(listener: (view: ConnectionView) => void): () => void
}

export function resolveGateway(
  saved: Saved | null,
  env: Record<string, string | undefined>,
  readOpenclawConfig: () => string | null,
): GatewayConfig {
  if (saved) return { url: saved.url, token: saved.token, source: 'saved' }
  const envUrl = env['MARU_GATEWAY_URL'] || undefined
  const envToken = env['OPENCLAW_GATEWAY_TOKEN'] || undefined
  const url = envUrl ?? DEFAULT_GATEWAY_URL
  if (envToken) return { url, token: envToken, source: 'env' }
  const local = isLoopbackUrl(url) ? tokenFromOpenclawConfig(readOpenclawConfig()) : undefined
  if (local) return { url, token: local, source: 'local-openclaw' }
  return { url, token: undefined, source: envUrl ? 'env' : 'default' }
}

export function tokenFromOpenclawConfig(text: string | null): string | undefined {
  if (!text) return undefined
  try {
    const token: unknown = (JSON.parse(text) as { gateway?: { auth?: { token?: unknown } } })
      .gateway?.auth?.token
    return typeof token === 'string' && token !== '' ? token : undefined
  } catch {
    return undefined
  }
}

export function readOpenclawConfig(): string | null {
  try {
    return readFileSync(join(homedir(), '.openclaw', 'openclaw.json'), 'utf8')
  } catch {
    return null
  }
}

export function settingsFile(path: string): SettingsFile {
  return {
    read() {
      try {
        return readFileSync(path, 'utf8')
      } catch {
        return null
      }
    },
    write(text) {
      rmSync(path, { force: true })
      writeFileSync(path, text, { mode: 0o600 })
    },
  }
}

type StoredFile = { version: 1; url: string; token: string | null }

async function loadSaved(deps: ConnectionConfigDeps, secure: boolean): Promise<Saved | null> {
  const text = deps.file.read()
  if (!text) return null
  let stored: Partial<StoredFile>
  try {
    stored = JSON.parse(text) as Partial<StoredFile>
  } catch {
    deps.log?.('the saved Gateway connection could not be read, so it is ignored')
    return null
  }
  if (typeof stored.url !== 'string' || gatewayUrlError(stored.url)) return null
  if (typeof stored.token !== 'string') return { url: stored.url, token: undefined }
  if (!secure) {
    deps.log?.('secure storage is unavailable, so the saved Gateway token cannot be read')
    return { url: stored.url, token: undefined, sealed: stored.token }
  }
  try {
    const { result } = await deps.secrets.decryptStringAsync(Buffer.from(stored.token, 'base64'))
    return { url: stored.url, token: result }
  } catch {
    deps.log?.('the saved Gateway token could not be decrypted, so it is ignored')
    return { url: stored.url, token: undefined, sealed: stored.token }
  }
}

const INITIAL_STATUS: ConnectionState = { kind: 'connecting' }

export async function loadConnectionConfig(deps: ConnectionConfigDeps): Promise<ConnectionConfig> {
  const secure = await deps.secrets.isAsyncEncryptionAvailable()
  let saved = await loadSaved(deps, secure)
  let status = INITIAL_STATUS
  const configListeners = new Set<() => void>()
  const viewListeners = new Set<(view: ConnectionView) => void>()

  const current = () => resolveGateway(saved, deps.env, deps.readOpenclawConfig)

  const view = (): ConnectionView => {
    const config = current()
    return {
      url: config.url,
      hasToken: config.token !== undefined,
      source: config.source,
      status,
      canSaveToken: secure,
    }
  }

  const emitView = () => {
    const next = view()
    for (const listener of viewListeners) listener(next)
  }

  const draftConfig = (draft: ConnectionDraft) => {
    const url = draft.url.trim()
    switch (draft.token.kind) {
      case 'replace':
        return { url, token: draft.token.value }
      case 'clear':
        return { url, token: undefined }
      case 'keep': {
        if (saved) return { url, token: saved.token }
        const active = current()
        return { url, token: active.url === url ? active.token : undefined }
      }
    }
  }

  return {
    current,
    view,
    draftConfig,
    async save(draft) {
      const next = draftConfig(draft)
      const urlError = gatewayUrlError(next.url)
      if (urlError) return { ok: false, error: urlError }
      const sealed = draft.token.kind === 'keep' ? saved?.sealed : undefined
      if (next.token !== undefined && !secure) {
        return {
          ok: false,
          error: 'This system has no secure storage, so the token cannot be saved.',
        }
      }
      try {
        const stored: StoredFile = {
          version: 1,
          url: next.url,
          token:
            next.token === undefined
              ? (sealed ?? null)
              : (await deps.secrets.encryptStringAsync(next.token)).toString('base64'),
        }
        deps.file.write(`${JSON.stringify(stored, null, 2)}\n`)
      } catch (error) {
        return {
          ok: false,
          error: `Could not save the connection: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      saved = sealed ? { ...next, sealed } : next
      status = INITIAL_STATUS
      for (const listener of configListeners) {
        try {
          listener()
        } catch (error) {
          deps.log?.(
            `reconnect after save failed: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
      emitView()
      return { ok: true, view: view() }
    },
    setStatus(next) {
      status = next
      emitView()
    },
    onConfigChange(listener) {
      configListeners.add(listener)
      return () => configListeners.delete(listener)
    },
    onViewChange(listener) {
      viewListeners.add(listener)
      return () => viewListeners.delete(listener)
    },
  }
}
