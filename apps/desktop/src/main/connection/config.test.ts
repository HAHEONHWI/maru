import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_GATEWAY_URL } from '../../shared/connection'
import { loadConnectionConfig, resolveGateway, type SecretBox, type SettingsFile } from './config'

const LOCAL_TOKEN = 'local-file-token'
const SAVED_TOKEN = 'saved-remote-token'
const CF_ID = 'cf-client-id.access'
const CF_SECRET = 'cf-client-secret-value'
const REMOTE = 'wss://gateway.example.com'
const openclaw = () => JSON.stringify({ gateway: { auth: { token: LOCAL_TOKEN } } })
const keepDraft = {
  token: { kind: 'keep' as const },
  cfAccessClientId: { kind: 'keep' as const },
  cfAccessClientSecret: { kind: 'keep' as const },
}

function fakeSecrets(available = true): SecretBox {
  return {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (plain) => Buffer.from(`sealed:${[...plain].reverse().join('')}`),
    decryptStringAsync: async (sealed) => ({
      result: [...sealed.toString().replace(/^sealed:/, '')].reverse().join(''),
    }),
  }
}

function memoryFile(initial: string | null = null): SettingsFile & { text: string | null } {
  return {
    text: initial,
    read() {
      return this.text
    },
    write(text) {
      this.text = text
    },
  }
}

async function setup({
  env = {},
  file = memoryFile(),
  secrets = fakeSecrets(),
}: {
  env?: Record<string, string>
  file?: ReturnType<typeof memoryFile>
  secrets?: SecretBox
} = {}) {
  const config = await loadConnectionConfig({
    file,
    secrets,
    env,
    readOpenclawConfig: openclaw,
    deviceId: 'test-device-id',
  })
  return { config, file }
}

describe('resolveGateway', () => {
  it('prefers saved settings over the environment and the local config', () => {
    expect(
      resolveGateway(
        {
          url: REMOTE,
          token: SAVED_TOKEN,
          cfAccess: { clientId: CF_ID, clientSecret: CF_SECRET },
        },
        {
          MARU_GATEWAY_URL: 'ws://127.0.0.1:1',
          OPENCLAW_GATEWAY_TOKEN: 'env-token',
          MARU_CF_ACCESS_CLIENT_ID: 'env-id',
          MARU_CF_ACCESS_CLIENT_SECRET: 'env-secret',
        },
        openclaw,
      ),
    ).toEqual({
      url: REMOTE,
      token: SAVED_TOKEN,
      cloudflareAccess: { clientId: CF_ID, clientSecret: CF_SECRET },
      source: 'saved',
    })
  })

  it('never falls back to the local config when settings are saved', () => {
    expect(
      resolveGateway({ url: DEFAULT_GATEWAY_URL, token: undefined, cfAccess: {} }, {}, openclaw),
    ).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: undefined,
      cloudflareAccess: undefined,
      source: 'saved',
    })
  })

  it('uses the environment when nothing is saved', () => {
    expect(
      resolveGateway(
        null,
        {
          MARU_GATEWAY_URL: REMOTE,
          OPENCLAW_GATEWAY_TOKEN: 'env-token',
          MARU_CF_ACCESS_CLIENT_ID: CF_ID,
          MARU_CF_ACCESS_CLIENT_SECRET: CF_SECRET,
        },
        openclaw,
      ),
    ).toEqual({
      url: REMOTE,
      token: 'env-token',
      cloudflareAccess: { clientId: CF_ID, clientSecret: CF_SECRET },
      source: 'env',
    })
  })

  it('reads the local OpenClaw token only for a loopback URL', () => {
    expect(resolveGateway(null, {}, openclaw)).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: LOCAL_TOKEN,
      cloudflareAccess: undefined,
      source: 'local-openclaw',
    })
    expect(resolveGateway(null, { MARU_GATEWAY_URL: 'ws://localhost:18789' }, openclaw)).toEqual({
      url: 'ws://localhost:18789',
      token: LOCAL_TOKEN,
      cloudflareAccess: undefined,
      source: 'local-openclaw',
    })
    expect(resolveGateway(null, { MARU_GATEWAY_URL: REMOTE }, openclaw)).toEqual({
      url: REMOTE,
      token: undefined,
      cloudflareAccess: undefined,
      source: 'env',
    })
  })

  it('has no token when the local config is missing, malformed, or lacks one', () => {
    expect(resolveGateway(null, {}, () => null)).toMatchObject({
      token: undefined,
      source: 'default',
    })
    expect(resolveGateway(null, {}, () => '{ nope').token).toBeUndefined()
    expect(
      resolveGateway(null, {}, () => '{"gateway":{"auth":{"token":42}}}').token,
    ).toBeUndefined()
  })
})

describe('loadConnectionConfig', () => {
  it('saves the token and Access pair encrypted and reads them back after a restart', async () => {
    const { config, file } = await setup()
    const saved = await config.save({
      url: REMOTE,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'replace', value: CF_ID },
      cfAccessClientSecret: { kind: 'replace', value: CF_SECRET },
    })

    expect(saved).toMatchObject({
      ok: true,
      view: {
        url: REMOTE,
        hasToken: true,
        hasCfAccessClientId: true,
        hasCfAccessClientSecret: true,
        source: 'saved',
      },
    })
    expect(file.text).not.toContain(SAVED_TOKEN)
    expect(file.text).not.toContain(CF_ID)
    expect(file.text).not.toContain(CF_SECRET)
    expect(JSON.stringify(saved)).not.toContain(SAVED_TOKEN)
    expect(JSON.stringify(saved)).not.toContain(CF_SECRET)

    const restarted = (await setup({ file })).config
    expect(restarted.current()).toEqual({
      url: REMOTE,
      token: SAVED_TOKEN,
      cloudflareAccess: { clientId: CF_ID, clientSecret: CF_SECRET },
      source: 'saved',
    })
  })

  it('clears the saved token without falling back to the local one', async () => {
    const { config } = await setup()
    await config.save({
      url: DEFAULT_GATEWAY_URL,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
    await config.save({
      url: DEFAULT_GATEWAY_URL,
      token: { kind: 'clear' },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })

    expect(config.current()).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: undefined,
      cloudflareAccess: undefined,
      source: 'saved',
    })
    expect(config.view().hasToken).toBe(false)
  })

  it('keeps a saved token across a URL change, but never carries the local token to a new URL', async () => {
    const local = (await setup()).config
    expect(local.draftConfig({ url: DEFAULT_GATEWAY_URL, ...keepDraft }).token).toBe(LOCAL_TOKEN)
    expect(local.draftConfig({ url: REMOTE, ...keepDraft }).token).toBeUndefined()

    await local.save({
      url: REMOTE,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
    await local.save({ url: 'wss://other.example.com', ...keepDraft })
    expect(local.current().token).toBe(SAVED_TOKEN)
  })

  it('does not fall back to env Access credentials once settings are saved', async () => {
    const { config } = await setup({
      env: {
        MARU_CF_ACCESS_CLIENT_ID: CF_ID,
        MARU_CF_ACCESS_CLIENT_SECRET: CF_SECRET,
      },
    })
    expect(config.current().cloudflareAccess).toEqual({
      clientId: CF_ID,
      clientSecret: CF_SECRET,
    })
    await config.save({
      url: REMOTE,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'clear' },
      cfAccessClientSecret: { kind: 'clear' },
    })
    expect(config.current().cloudflareAccess).toBeUndefined()
  })

  it('rejects a non-WebSocket URL and a token it cannot encrypt', async () => {
    expect(
      await (
        await setup()
      ).config.save({
        url: 'http://gateway.example.com',
        ...keepDraft,
      }),
    ).toEqual({
      ok: false,
      error: expect.stringContaining('ws://') as string,
    })
    const insecure = await setup({ secrets: fakeSecrets(false) })
    expect(
      await insecure.config.save({
        url: REMOTE,
        token: { kind: 'replace', value: SAVED_TOKEN },
        cfAccessClientId: { kind: 'keep' },
        cfAccessClientSecret: { kind: 'keep' },
      }),
    ).toMatchObject({ ok: false })
    expect(insecure.file.text).toBeNull()
    expect(insecure.config.view().canSaveToken).toBe(false)
  })

  it('notifies for a reconnect on every save and pushes status changes to the view', async () => {
    const { config } = await setup()
    const reconnect = vi.fn()
    const views = vi.fn()
    config.onConfigChange(reconnect)
    config.onViewChange(views)

    await config.save({
      url: REMOTE,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
    await config.save({ url: REMOTE, ...keepDraft })
    config.setStatus({ kind: 'connected', serverVersion: '2026.11.3', scopes: [], methods: [] })

    expect(reconnect).toHaveBeenCalledTimes(2)
    expect(views).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: { kind: 'connected', serverVersion: '2026.11.3', scopes: [], methods: [] },
      }),
    )
    expect(JSON.stringify(views.mock.calls)).not.toContain(SAVED_TOKEN)
  })

  it('keeps a token it cannot decrypt when saving a new URL', async () => {
    const { config, file } = await setup()
    await config.save({
      url: REMOTE,
      token: { kind: 'replace', value: SAVED_TOKEN },
      cfAccessClientId: { kind: 'keep' },
      cfAccessClientSecret: { kind: 'keep' },
    })
    const sealed = (JSON.parse(file.text ?? '{}') as { token: string }).token

    const locked = (await setup({ file, secrets: fakeSecrets(false) })).config
    expect(locked.current()).toMatchObject({ url: REMOTE, token: undefined })
    expect(await locked.save({ url: 'wss://other.example.com', ...keepDraft })).toMatchObject({
      ok: true,
    })
    expect(JSON.parse(file.text ?? '{}')).toMatchObject({
      url: 'wss://other.example.com',
      token: sealed,
    })

    const unlocked = (await setup({ file })).config
    expect(unlocked.current().token).toBe(SAVED_TOKEN)
  })

  it('ignores a corrupt settings file', async () => {
    expect((await setup({ file: memoryFile('{ not json') })).config.current().source).toBe(
      'local-openclaw',
    )
  })
})
