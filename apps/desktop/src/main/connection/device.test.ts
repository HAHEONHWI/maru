import { createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { SecretBox, SettingsFile } from './config'
import { boundedSecrets } from './config'
import { loadDeviceRegistry } from './device'

const GATEWAY = 'wss://gateway.example.com'
const OTHER_GATEWAY = 'wss://other.example.com'
const DEVICE_TOKEN = 'synthetic-device-token-1'

const xor = (bytes: Uint8Array) => Buffer.from(bytes.map((byte) => byte ^ 0x5a))

function secretBox(overrides: Partial<SecretBox> = {}): SecretBox {
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (plain) => xor(Buffer.from(plain)),
    decryptStringAsync: async (sealed) => ({ result: xor(sealed).toString() }),
    ...overrides,
  }
}

function memoryFile(initial: string | null = null) {
  let text = initial
  let writes = 0
  const file: SettingsFile = {
    read: () => text,
    write: (next) => {
      writes += 1
      text = next
    },
  }
  return { file, text: () => text, writes: () => writes }
}

const operator = (deviceId: string) => ({ deviceId, role: 'operator' })

describe('device registry', () => {
  it('creates one Ed25519 identity and returns it again after a restart', async () => {
    const disk = memoryFile()
    const first = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    const identity = first.forGateway(GATEWAY).identity()

    const second = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })

    expect(first.persistent).toBe(true)
    expect(second.deviceId).toBe(first.deviceId)
    expect(second.forGateway(OTHER_GATEWAY).identity()).toEqual(identity)
    expect(createPublicKey(identity.publicKeyPem).asymmetricKeyType).toBe('ed25519')
    const signature = first
      .forGateway(GATEWAY)
      .hostDeps.signDevicePayload?.(identity.privateKeyPem, 'v3|payload')
    expect(
      verify(
        null,
        Buffer.from('v3|payload'),
        identity.publicKeyPem,
        Buffer.from(signature ?? '', 'base64url'),
      ),
    ).toBe(true)
  })

  it('never writes the private key or a device token in plain text', async () => {
    const disk = memoryFile()
    const registry = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    const { identity, hostDeps } = registry.forGateway(GATEWAY)
    await hostDeps.storeDeviceAuthToken?.({
      ...operator(registry.deviceId),
      token: DEVICE_TOKEN,
      scopes: ['operator.read'],
    })

    const text = disk.text() ?? ''
    const keyBody = identity()
      .privateKeyPem.split('\n')
      .filter((line) => line && !line.startsWith('-----'))
      .join('')
    expect(text).toContain(registry.deviceId)
    expect(text).not.toContain('PRIVATE KEY')
    expect(text).not.toContain(keyBody)
    expect(text).not.toContain(DEVICE_TOKEN)
  })

  it('keeps device tokens across a restart', async () => {
    const disk = memoryFile()
    const registry = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    await registry.forGateway(GATEWAY).hostDeps.storeDeviceAuthToken?.({
      ...operator(registry.deviceId),
      token: DEVICE_TOKEN,
      scopes: ['operator.read', 'operator.write'],
    })

    const reloaded = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })

    expect(
      reloaded.forGateway(GATEWAY).hostDeps.loadDeviceAuthToken?.(operator(reloaded.deviceId)),
    ).toEqual({ token: DEVICE_TOKEN, scopes: ['operator.read', 'operator.write'] })
  })

  it('skips a store or clear whose expected token is stale', async () => {
    const disk = memoryFile()
    const registry = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    const { hostDeps } = registry.forGateway(GATEWAY)
    const id = operator(registry.deviceId)
    await hostDeps.storeDeviceAuthToken?.({
      ...id,
      token: 'tok-1',
      scopes: [],
      expectedToken: null,
    })
    await hostDeps.storeDeviceAuthToken?.({
      ...id,
      token: 'tok-2',
      scopes: [],
      expectedToken: 'tok-0',
    })
    await hostDeps.clearDeviceAuthToken?.({ ...id, expectedToken: 'tok-0' })
    expect(hostDeps.loadDeviceAuthToken?.(id)).toEqual({ token: 'tok-1', scopes: [] })

    await hostDeps.clearDeviceAuthToken?.({ ...id, expectedToken: 'tok-1' })
    expect(hostDeps.loadDeviceAuthToken?.(id)).toBeNull()
    const reloaded = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    expect(reloaded.forGateway(GATEWAY).hostDeps.loadDeviceAuthToken?.(id)).toBeNull()
  })

  it('keeps each Gateway origin’s device token to itself', async () => {
    const registry = await loadDeviceRegistry({ file: memoryFile().file, secrets: secretBox() })
    const id = operator(registry.deviceId)
    await registry
      .forGateway(GATEWAY)
      .hostDeps.storeDeviceAuthToken?.({ ...id, token: DEVICE_TOKEN, scopes: [] })

    const load = (url: string) => registry.forGateway(url).hostDeps.loadDeviceAuthToken?.(id)
    expect(load(`${GATEWAY}/some/path`)).toMatchObject({ token: DEVICE_TOKEN })
    expect(load(OTHER_GATEWAY)).toBeNull()
    expect(load('ws://gateway.example.com')).toBeNull()
    expect(load('wss://gateway.example.com:8443')).toBeNull()
  })

  it('writes queued token changes in order so the last one wins', async () => {
    const disk = memoryFile()
    let calls = 0
    const slowFirst = secretBox({
      encryptStringAsync: async (plain) => {
        const delay = calls++ === 1 ? 20 : 0
        await new Promise((resolve) => setTimeout(resolve, delay))
        return xor(Buffer.from(plain))
      },
    })
    const registry = await loadDeviceRegistry({ file: disk.file, secrets: slowFirst })
    const { hostDeps } = registry.forGateway(GATEWAY)
    const id = operator(registry.deviceId)

    await Promise.all([
      hostDeps.storeDeviceAuthToken?.({ ...id, token: 'tok-1', scopes: [] }),
      hostDeps.storeDeviceAuthToken?.({ ...id, token: 'tok-2', scopes: [] }),
    ])

    const reloaded = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    expect(reloaded.forGateway(GATEWAY).hostDeps.loadDeviceAuthToken?.(id)).toMatchObject({
      token: 'tok-2',
    })
  })

  it('keeps the identity in memory and writes nothing without secure storage', async () => {
    const disk = memoryFile()
    const logs: string[] = []
    const registry = await loadDeviceRegistry({
      file: disk.file,
      secrets: secretBox({ isAsyncEncryptionAvailable: async () => false }),
      log: (message) => logs.push(message),
    })
    const { hostDeps } = registry.forGateway(GATEWAY)
    const id = operator(registry.deviceId)
    await hostDeps.storeDeviceAuthToken?.({ ...id, token: DEVICE_TOKEN, scopes: [] })

    expect(registry.persistent).toBe(false)
    expect(registry.unsavedReason).toBe('secure storage is unavailable')
    expect(registry.deviceId).toMatch(/^[0-9a-f]{64}$/)
    expect(hostDeps.loadDeviceAuthToken?.(id)).toMatchObject({ token: DEVICE_TOKEN })
    expect(disk.writes()).toBe(0)
    expect(logs).toEqual([expect.stringContaining('secure storage is unavailable')])
  })

  it('creates a new identity when the saved key no longer decrypts', async () => {
    const disk = memoryFile()
    const original = await loadDeviceRegistry({ file: disk.file, secrets: secretBox() })
    const logs: string[] = []

    const replaced = await loadDeviceRegistry({
      file: disk.file,
      secrets: secretBox({
        decryptStringAsync: () => Promise.reject(new Error('keychain changed')),
      }),
      log: (message) => logs.push(message),
    })

    expect(replaced.persistent).toBe(true)
    expect(replaced.deviceId).not.toBe(original.deviceId)
    expect(disk.text()).toContain(replaced.deviceId)
    expect(logs).toEqual([expect.stringContaining('approve it on the Gateway again')])
  })

  it('creates a new identity when the saved file is not a device identity', async () => {
    const disk = memoryFile('{"version":1,"deviceId":"not-a-hash"}')
    const registry = await loadDeviceRegistry({
      file: disk.file,
      secrets: secretBox(),
      log: () => undefined,
    })

    expect(registry.deviceId).toMatch(/^[0-9a-f]{64}$/)
    expect(disk.text()).toContain(registry.deviceId)
  })

  // On macOS, Electron's async safeStorage waits for the Keychain and never answers false.
  it('gives up on a Keychain that never answers and says so, instead of hanging startup', async () => {
    const disk = memoryFile()
    const pending = () => new Promise<never>(() => undefined)
    const registry = await loadDeviceRegistry({
      file: disk.file,
      secrets: boundedSecrets(
        secretBox({ isAsyncEncryptionAvailable: pending, encryptStringAsync: pending }),
        20,
      ),
      log: () => undefined,
    })

    expect(registry.persistent).toBe(false)
    expect(registry.unsavedReason).toMatch(/did not answer within/)
    expect(disk.writes()).toBe(0)
  })

  it('reports a Keychain refusal as the reason the identity is not saved', async () => {
    const disk = memoryFile()
    const registry = await loadDeviceRegistry({
      file: disk.file,
      secrets: secretBox({
        encryptStringAsync: () => Promise.reject(new Error('User denied Keychain access')),
      }),
      log: () => undefined,
    })

    expect(registry.persistent).toBe(false)
    expect(registry.unsavedReason).toContain('User denied Keychain access')
  })
})
