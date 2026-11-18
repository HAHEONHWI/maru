import {
  createDeviceIdentity,
  deriveDeviceId,
  publicKeyRawBase64Url,
  signDevicePayload,
  type DeviceIdentity,
  type DeviceStore,
} from '@chaeyn/maru-openclaw-bridge'
import type { SecretBox, SettingsFile } from './config'

/** One device identity per install, shared by every Gateway connection. */
export type DeviceRegistry = {
  readonly deviceId: string
  /** False when the OS has no secure storage, so the identity lasts until Maru quits. */
  readonly persistent: boolean
  /** Why the identity is kept only in memory, or null when it is saved. */
  readonly unsavedReason: string | null
  /** The raw Ed25519 public key in base64url, as a Maru Server stores it at pairing. */
  readonly publicKey: string
  /** Signs UTF-8 text with the device key; base64url. */
  sign(text: string): string
  forGateway(url: string): DeviceStore
}

export type DeviceRegistryDeps = {
  file: SettingsFile
  secrets: SecretBox
  log?: (message: string) => void
  now?: () => number
}

type StoredToken = { sealedToken: string; scopes: string[]; updatedAtMs: number }

type StoredDevice = {
  version: 1
  deviceId: string
  publicKeyPem: string
  sealedPrivateKey: string
  createdAtMs: number
  tokens: Record<string, Record<string, StoredToken>>
}

type TokenRecord = { token: string; scopes: string[]; updatedAtMs: number }

/** Gateway origin → role → device token. */
type TokenTable = Map<string, Map<string, TokenRecord>>

type Saved = { sealedPrivateKey: string; createdAtMs: number }

type Restored = { identity: DeviceIdentity; saved: Saved; tokens: TokenTable }

/** Device tokens are keyed by origin, so a token one Gateway issued is never sent to another. */
export function gatewayKey(url: string): string {
  const { protocol, host } = new URL(url)
  return `${protocol}//${host}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStoredToken(value: unknown): StoredToken | null {
  if (!isRecord(value) || typeof value.sealedToken !== 'string') return null
  const scopes = Array.isArray(value.scopes)
    ? value.scopes.filter((scope): scope is string => typeof scope === 'string')
    : []
  const updatedAtMs = typeof value.updatedAtMs === 'number' ? value.updatedAtMs : 0
  return { sealedToken: value.sealedToken, scopes, updatedAtMs }
}

function parseStoredDevice(value: unknown): StoredDevice | null {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.deviceId !== 'string' ||
    typeof value.publicKeyPem !== 'string' ||
    typeof value.sealedPrivateKey !== 'string'
  ) {
    return null
  }
  const tokens: StoredDevice['tokens'] = {}
  for (const [gateway, roles] of Object.entries(isRecord(value.tokens) ? value.tokens : {})) {
    if (!isRecord(roles)) continue
    for (const [role, raw] of Object.entries(roles)) {
      const token = parseStoredToken(raw)
      if (token) (tokens[gateway] ??= {})[role] = token
    }
  }
  return {
    version: 1,
    deviceId: value.deviceId,
    publicKeyPem: value.publicKeyPem,
    sealedPrivateKey: value.sealedPrivateKey,
    createdAtMs: typeof value.createdAtMs === 'number' ? value.createdAtMs : 0,
    tokens,
  }
}

async function seal(secrets: SecretBox, plain: string): Promise<string> {
  return (await secrets.encryptStringAsync(plain)).toString('base64')
}

async function unseal(secrets: SecretBox, sealed: string): Promise<string> {
  return (await secrets.decryptStringAsync(Buffer.from(sealed, 'base64'))).result
}

async function restore(deps: DeviceRegistryDeps): Promise<Restored | null> {
  const text = deps.file.read()
  if (text === null) return null
  try {
    const stored = parseStoredDevice(JSON.parse(text))
    if (!stored || deriveDeviceId(stored.publicKeyPem) !== stored.deviceId) {
      throw new Error('the file does not hold a valid device identity')
    }
    const privateKeyPem = await unseal(deps.secrets, stored.sealedPrivateKey)
    const tokens: TokenTable = new Map()
    for (const [gateway, roles] of Object.entries(stored.tokens)) {
      for (const [role, { sealedToken, scopes, updatedAtMs }] of Object.entries(roles)) {
        // A token that no longer decrypts only costs a fresh one from the Gateway on the next connect.
        const token = await unseal(deps.secrets, sealedToken).catch(() => null)
        if (token === null) continue
        let byRole = tokens.get(gateway)
        if (!byRole) tokens.set(gateway, (byRole = new Map()))
        byRole.set(role, { token, scopes, updatedAtMs })
      }
    }
    return {
      identity: { deviceId: stored.deviceId, publicKeyPem: stored.publicKeyPem, privateKeyPem },
      saved: { sealedPrivateKey: stored.sealedPrivateKey, createdAtMs: stored.createdAtMs },
      tokens,
    }
  } catch (error) {
    deps.log?.(
      `the saved device identity could not be read (${messageOf(error)}), so Maru created a new one; approve it on the Gateway again`,
    )
    return null
  }
}

function deviceFileText(
  identity: DeviceIdentity,
  saved: Saved,
  tokens: StoredDevice['tokens'],
): string {
  const stored: StoredDevice = {
    version: 1,
    deviceId: identity.deviceId,
    publicKeyPem: identity.publicKeyPem,
    sealedPrivateKey: saved.sealedPrivateKey,
    createdAtMs: saved.createdAtMs,
    tokens,
  }
  return `${JSON.stringify(stored, null, 2)}\n`
}

function createRegistry(
  deps: DeviceRegistryDeps,
  identity: DeviceIdentity,
  saved: Saved | null,
  tokens: TokenTable,
  unsavedReason: string | null = null,
): DeviceRegistry {
  const now = deps.now ?? Date.now

  const writeFile = async (vault: Saved) => {
    const entries = [...tokens].flatMap(([gateway, byRole]) =>
      [...byRole].map(([role, record]) => ({ gateway, role, record })),
    )
    const sealed = await Promise.all(
      entries.map(async ({ gateway, role, record }) => ({
        gateway,
        role,
        stored: {
          sealedToken: await seal(deps.secrets, record.token),
          scopes: record.scopes,
          updatedAtMs: record.updatedAtMs,
        },
      })),
    )
    const storedTokens: StoredDevice['tokens'] = {}
    for (const { gateway, role, stored } of sealed) (storedTokens[gateway] ??= {})[role] = stored
    deps.file.write(deviceFileText(identity, vault, storedTokens))
  }

  let writes: Promise<void> = Promise.resolve()
  // Each write snapshots the table when it runs, so queued writes land in order and the last one wins.
  const persist = (): Promise<void> | undefined => {
    if (!saved) return undefined
    const vault = saved
    writes = writes
      .then(() => writeFile(vault))
      .catch((error: unknown) => {
        deps.log?.(`the device token could not be saved: ${messageOf(error)}`)
      })
    return writes
  }

  const forGateway = (url: string): DeviceStore => {
    const gateway = gatewayKey(url)
    return {
      identity: () => identity,
      hostDeps: {
        loadOrCreateDeviceIdentity: () => identity,
        signDevicePayload,
        publicKeyRawBase64UrlFromPem: publicKeyRawBase64Url,
        loadDeviceAuthToken: ({ role }) => {
          const record = tokens.get(gateway)?.get(role)
          return record ? { token: record.token, scopes: record.scopes } : null
        },
        storeDeviceAuthToken: ({ role, token, scopes, expectedToken }) => {
          let byRole = tokens.get(gateway)
          const current = byRole?.get(role)?.token ?? null
          if (expectedToken !== undefined && current !== expectedToken) return undefined
          if (!byRole) tokens.set(gateway, (byRole = new Map()))
          byRole.set(role, { token, scopes, updatedAtMs: now() })
          return persist()
        },
        clearDeviceAuthToken: ({ role, expectedToken }) => {
          const byRole = tokens.get(gateway)
          const current = byRole?.get(role)
          if (!byRole || !current) return undefined
          if (expectedToken !== undefined && current.token !== expectedToken) return undefined
          byRole.delete(role)
          return persist()
        },
      },
    }
  }

  return {
    deviceId: identity.deviceId,
    persistent: saved !== null,
    unsavedReason,
    publicKey: publicKeyRawBase64Url(identity.publicKeyPem),
    sign: (text) => signDevicePayload(identity.privateKeyPem, text),
    forGateway,
  }
}

export async function loadDeviceRegistry(deps: DeviceRegistryDeps): Promise<DeviceRegistry> {
  const available = await deps.secrets
    .isAsyncEncryptionAvailable()
    .then((ok) => (ok ? null : 'secure storage is unavailable'))
    .catch((error: unknown) => messageOf(error))
  if (available !== null) {
    deps.log?.(
      `${available}, so this device identity lasts until Maru quits and a remote Gateway asks for approval again next time`,
    )
    return createRegistry(deps, createDeviceIdentity(), null, new Map(), available)
  }
  const restored = await restore(deps)
  if (restored) return createRegistry(deps, restored.identity, restored.saved, restored.tokens)

  const identity = createDeviceIdentity()
  try {
    const saved: Saved = {
      sealedPrivateKey: await seal(deps.secrets, identity.privateKeyPem),
      createdAtMs: (deps.now ?? Date.now)(),
    }
    deps.file.write(deviceFileText(identity, saved, {}))
    return createRegistry(deps, identity, saved, new Map())
  } catch (error) {
    const reason = `the device identity could not be saved: ${messageOf(error)}`
    deps.log?.(`${reason}, so it lasts until Maru quits`)
    return createRegistry(deps, identity, null, new Map(), reason)
  }
}
