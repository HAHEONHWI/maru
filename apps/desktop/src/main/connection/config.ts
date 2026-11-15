import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CloudflareAccessCredentials } from '@chaeyn/maru-openclaw-bridge'
import type { ConnectionState } from '../../shared/assistant'
import {
  DEFAULT_GATEWAY_URL,
  gatewayUrlError,
  isLoopbackUrl,
  type ConnectionDraft,
  type ConnectionSource,
  type ConnectionView,
  type SaveResult,
  type TokenChange,
} from '../../shared/connection'

export type GatewayTarget = {
  url: string
  token: string | undefined
  cloudflareAccess: CloudflareAccessCredentials | undefined
}

/** `source` names where the token came from, or where the URL came from when there is no token. */
export type GatewayConfig = GatewayTarget & { source: ConnectionSource }

/** The subset of Electron's safeStorage this module uses. */
export type SecretBox = {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string }>
}

export const SECURE_STORAGE_DEADLINE_MS = 10_000

function withDeadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(new Error(`secure storage did not answer within ${String(ms / 1000)} s (${what})`)),
      ms,
    )
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

/**
 * Bounds every secure storage call. On macOS each call waits for the Keychain, which can stall on a
 * prompt nobody sees; a stall then reads as "unavailable" with a reason instead of a silent hang.
 */
export function boundedSecrets(secrets: SecretBox, ms = SECURE_STORAGE_DEADLINE_MS): SecretBox {
  return {
    isAsyncEncryptionAvailable: () =>
      withDeadline(secrets.isAsyncEncryptionAvailable(), ms, 'availability check'),
    encryptStringAsync: (plain) => withDeadline(secrets.encryptStringAsync(plain), ms, 'encrypt'),
    decryptStringAsync: (sealed) => withDeadline(secrets.decryptStringAsync(sealed), ms, 'decrypt'),
  }
}

export type SettingsFile = {
  read(): string | null
  write(text: string): void
}

type CfAccessSaved = {
  clientId?: string
  clientSecret?: string
  sealedClientId?: string
  sealedClientSecret?: string
}

/** `sealed` keeps a stored secret that could not be decrypted, so saving with "keep" does not erase it. */
type Saved = {
  url: string
  token: string | undefined
  sealed?: string
  cfAccess: CfAccessSaved
}

export type ConnectionConfigDeps = {
  file: SettingsFile
  secrets: SecretBox
  env: Record<string, string | undefined>
  readOpenclawConfig: () => string | null
  deviceId: string
  deviceUnsavedReason?: string | null
  log?: (message: string) => void
}

export type ConnectionConfig = {
  current(): GatewayConfig
  view(): ConnectionView
  /** The URL and secrets a save of this draft would use. A kept secret never follows a new URL unless it was saved. */
  draftConfig(draft: ConnectionDraft): GatewayTarget
  save(draft: ConnectionDraft): Promise<SaveResult>
  setStatus(status: ConnectionState): void
  /** Fires after every save, so saving also retries the connection. */
  onConfigChange(listener: () => void): () => void
  /** Fires whenever the renderer-facing view changes. */
  onViewChange(listener: (view: ConnectionView) => void): () => void
}

function envCfAccess(
  env: Record<string, string | undefined>,
): CloudflareAccessCredentials | undefined {
  const clientId = env['MARU_CF_ACCESS_CLIENT_ID']?.trim()
  const clientSecret = env['MARU_CF_ACCESS_CLIENT_SECRET']?.trim()
  if (!clientId || !clientSecret) return undefined
  return { clientId, clientSecret }
}

function pairOrUndefined(
  clientId: string | undefined,
  clientSecret: string | undefined,
): CloudflareAccessCredentials | undefined {
  if (!clientId || !clientSecret) return undefined
  return { clientId, clientSecret }
}

function cfAccessFromSaved(saved: CfAccessSaved): CloudflareAccessCredentials | undefined {
  return pairOrUndefined(saved.clientId, saved.clientSecret)
}

export function resolveGateway(
  saved: Saved | null,
  env: Record<string, string | undefined>,
  readOpenclawConfig: () => string | null,
): GatewayConfig {
  if (saved) {
    return {
      url: saved.url,
      token: saved.token,
      cloudflareAccess: cfAccessFromSaved(saved.cfAccess),
      source: 'saved',
    }
  }
  const envUrl = env['MARU_GATEWAY_URL'] || undefined
  const envToken = env['OPENCLAW_GATEWAY_TOKEN'] || undefined
  const url = envUrl ?? DEFAULT_GATEWAY_URL
  const cloudflareAccess = envCfAccess(env)
  if (envToken) return { url, token: envToken, cloudflareAccess, source: 'env' }
  const local = isLoopbackUrl(url) ? tokenFromOpenclawConfig(readOpenclawConfig()) : undefined
  if (local) return { url, token: local, cloudflareAccess, source: 'local-openclaw' }
  return { url, token: undefined, cloudflareAccess, source: envUrl ? 'env' : 'default' }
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
      const temp = `${path}.${String(process.pid)}.tmp`
      rmSync(temp, { force: true })
      writeFileSync(temp, text, { mode: 0o600 })
      renameSync(temp, path)
    },
  }
}

type StoredFile = {
  version: 1
  url: string
  token: string | null
  cfAccessClientId?: string | null
  cfAccessClientSecret?: string | null
}

async function decryptSecret(
  deps: ConnectionConfigDeps,
  sealed: string,
  secure: boolean,
  label: string,
): Promise<{ value: string | undefined; sealed?: string }> {
  if (!secure) {
    deps.log?.(`secure storage is unavailable, so the saved ${label} cannot be read`)
    return { value: undefined, sealed }
  }
  try {
    const { result } = await deps.secrets.decryptStringAsync(Buffer.from(sealed, 'base64'))
    return { value: result }
  } catch {
    deps.log?.(`the saved ${label} could not be decrypted, so it is ignored`)
    return { value: undefined, sealed }
  }
}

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

  const tokenField = typeof stored.token === 'string' ? stored.token : null
  const token =
    tokenField === null
      ? { value: undefined as string | undefined }
      : await decryptSecret(deps, tokenField, secure, 'Gateway token')

  const idField = typeof stored.cfAccessClientId === 'string' ? stored.cfAccessClientId : null
  const secretField =
    typeof stored.cfAccessClientSecret === 'string' ? stored.cfAccessClientSecret : null
  const clientId =
    idField === null
      ? { value: undefined as string | undefined }
      : await decryptSecret(deps, idField, secure, 'Cloudflare Access client id')
  const clientSecret =
    secretField === null
      ? { value: undefined as string | undefined }
      : await decryptSecret(deps, secretField, secure, 'Cloudflare Access client secret')

  return {
    url: stored.url,
    token: token.value,
    sealed: token.sealed,
    cfAccess: {
      clientId: clientId.value,
      clientSecret: clientSecret.value,
      sealedClientId: clientId.sealed,
      sealedClientSecret: clientSecret.sealed,
    },
  }
}

const INITIAL_STATUS: ConnectionState = { kind: 'connecting' }

export async function loadConnectionConfig(deps: ConnectionConfigDeps): Promise<ConnectionConfig> {
  const secure = await deps.secrets.isAsyncEncryptionAvailable().catch((error: unknown) => {
    deps.log?.(
      `secure storage is unavailable: ${error instanceof Error ? error.message : String(error)}`,
    )
    return false
  })
  let saved = await loadSaved(deps, secure)
  let status = INITIAL_STATUS
  const configListeners = new Set<() => void>()
  const viewListeners = new Set<(view: ConnectionView) => void>()

  const current = () => resolveGateway(saved, deps.env, deps.readOpenclawConfig)

  const view = (): ConnectionView => {
    const config = current()
    const hasCfAccessClientId = saved
      ? saved.cfAccess.clientId !== undefined
      : config.cloudflareAccess !== undefined
    const hasCfAccessClientSecret = saved
      ? saved.cfAccess.clientSecret !== undefined
      : config.cloudflareAccess !== undefined
    return {
      url: config.url,
      hasToken: config.token !== undefined,
      hasCfAccessClientId,
      hasCfAccessClientSecret,
      source: config.source,
      status,
      canSaveToken: secure,
      deviceId: deps.deviceId,
      deviceUnsavedReason: deps.deviceUnsavedReason ?? null,
    }
  }

  const emitView = () => {
    const next = view()
    for (const listener of viewListeners) listener(next)
  }

  const resolveSecret = (
    change: TokenChange,
    savedValue: string | undefined,
    activeValue: string | undefined,
    activeUrl: string,
    draftUrl: string,
    fromSaved: boolean,
  ): string | undefined => {
    switch (change.kind) {
      case 'replace':
        return change.value
      case 'clear':
        return undefined
      case 'keep':
        if (fromSaved) return savedValue
        return activeUrl === draftUrl ? activeValue : undefined
    }
  }

  const draftConfig = (draft: ConnectionDraft) => {
    const url = draft.url.trim()
    const active = current()
    const fromSaved = saved !== null
    const token = resolveSecret(draft.token, saved?.token, active.token, active.url, url, fromSaved)
    const clientId = resolveSecret(
      draft.cfAccessClientId,
      saved?.cfAccess.clientId,
      active.cloudflareAccess?.clientId,
      active.url,
      url,
      fromSaved,
    )
    const clientSecret = resolveSecret(
      draft.cfAccessClientSecret,
      saved?.cfAccess.clientSecret,
      active.cloudflareAccess?.clientSecret,
      active.url,
      url,
      fromSaved,
    )
    return {
      url,
      token,
      cloudflareAccess: pairOrUndefined(clientId, clientSecret),
      // Expose partials for save/view: callers that need individual fields use draftSecrets.
      _clientId: clientId,
      _clientSecret: clientSecret,
    }
  }

  const encryptOrNull = async (value: string | undefined, sealed: string | undefined) => {
    if (value === undefined) return sealed ?? null
    return (await deps.secrets.encryptStringAsync(value)).toString('base64')
  }

  return {
    current,
    view,
    draftConfig(draft) {
      const next = draftConfig(draft)
      return {
        url: next.url,
        token: next.token,
        cloudflareAccess: next.cloudflareAccess,
      }
    },
    async save(draft) {
      const next = draftConfig(draft)
      const urlError = gatewayUrlError(next.url)
      if (urlError) return { ok: false, error: urlError }
      const needsSecret =
        next.token !== undefined || next._clientId !== undefined || next._clientSecret !== undefined
      if (needsSecret && !secure) {
        return {
          ok: false,
          error: 'This system has no secure storage, so the credentials cannot be saved.',
        }
      }
      const keepSealed = draft.token.kind === 'keep' ? saved?.sealed : undefined
      const keepIdSealed =
        draft.cfAccessClientId.kind === 'keep' ? saved?.cfAccess.sealedClientId : undefined
      const keepSecretSealed =
        draft.cfAccessClientSecret.kind === 'keep' ? saved?.cfAccess.sealedClientSecret : undefined
      try {
        const stored: StoredFile = {
          version: 1,
          url: next.url,
          token: await encryptOrNull(next.token, keepSealed),
          cfAccessClientId: await encryptOrNull(next._clientId, keepIdSealed),
          cfAccessClientSecret: await encryptOrNull(next._clientSecret, keepSecretSealed),
        }
        deps.file.write(`${JSON.stringify(stored, null, 2)}\n`)
      } catch (error) {
        return {
          ok: false,
          error: `Could not save the connection: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
      saved = {
        url: next.url,
        token: next.token,
        sealed: keepSealed,
        cfAccess: {
          clientId: next._clientId,
          clientSecret: next._clientSecret,
          sealedClientId: keepIdSealed,
          sealedClientSecret: keepSecretSealed,
        },
      }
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
