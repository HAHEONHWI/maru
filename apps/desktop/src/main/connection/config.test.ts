import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_GATEWAY_URL } from '../../shared/connection'
import { createConnectionConfig, resolveGateway, type SecretBox, type SettingsFile } from './config'

const LOCAL_TOKEN = 'local-file-token'
const SAVED_TOKEN = 'saved-remote-token'
const REMOTE = 'wss://gateway.example.com'
const openclaw = () => JSON.stringify({ gateway: { auth: { token: LOCAL_TOKEN } } })

function fakeSecrets(available = true): SecretBox {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`sealed:${[...plain].reverse().join('')}`),
    decryptString: (sealed) => [...sealed.toString().replace(/^sealed:/, '')].reverse().join(''),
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

function setup({
  env = {},
  file = memoryFile(),
  secrets = fakeSecrets(),
}: {
  env?: Record<string, string>
  file?: ReturnType<typeof memoryFile>
  secrets?: SecretBox
} = {}) {
  const config = createConnectionConfig({ file, secrets, env, readOpenclawConfig: openclaw })
  return { config, file }
}

describe('resolveGateway', () => {
  it('prefers saved settings over the environment and the local config', () => {
    expect(
      resolveGateway(
        { url: REMOTE, token: SAVED_TOKEN },
        { MARU_GATEWAY_URL: 'ws://127.0.0.1:1', OPENCLAW_GATEWAY_TOKEN: 'env-token' },
        openclaw,
      ),
    ).toEqual({ url: REMOTE, token: SAVED_TOKEN, source: 'saved' })
  })

  it('never falls back to the local config when settings are saved', () => {
    expect(resolveGateway({ url: DEFAULT_GATEWAY_URL, token: undefined }, {}, openclaw)).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: undefined,
      source: 'saved',
    })
  })

  it('uses the environment when nothing is saved', () => {
    expect(
      resolveGateway(
        null,
        { MARU_GATEWAY_URL: REMOTE, OPENCLAW_GATEWAY_TOKEN: 'env-token' },
        openclaw,
      ),
    ).toEqual({ url: REMOTE, token: 'env-token', source: 'env' })
  })

  it('reads the local OpenClaw token only for a loopback URL', () => {
    expect(resolveGateway(null, {}, openclaw)).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: LOCAL_TOKEN,
      source: 'local-openclaw',
    })
    expect(resolveGateway(null, { MARU_GATEWAY_URL: 'ws://localhost:18789' }, openclaw).token).toBe(
      LOCAL_TOKEN,
    )
    expect(resolveGateway(null, { MARU_GATEWAY_URL: REMOTE }, openclaw).token).toBeUndefined()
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

describe('createConnectionConfig', () => {
  it('saves the token encrypted and reads it back after a restart', () => {
    const { config, file } = setup()
    const saved = config.save({ url: REMOTE, token: { kind: 'replace', value: SAVED_TOKEN } })

    expect(saved).toMatchObject({
      ok: true,
      view: { url: REMOTE, hasToken: true, source: 'saved' },
    })
    expect(file.text).not.toContain(SAVED_TOKEN)
    expect(JSON.stringify(saved)).not.toContain(SAVED_TOKEN)

    const restarted = setup({ file }).config
    expect(restarted.current()).toEqual({ url: REMOTE, token: SAVED_TOKEN, source: 'saved' })
  })

  it('clears the saved token without falling back to the local one', () => {
    const { config } = setup()
    config.save({ url: DEFAULT_GATEWAY_URL, token: { kind: 'replace', value: SAVED_TOKEN } })
    config.save({ url: DEFAULT_GATEWAY_URL, token: { kind: 'clear' } })

    expect(config.current()).toEqual({
      url: DEFAULT_GATEWAY_URL,
      token: undefined,
      source: 'saved',
    })
    expect(config.view().hasToken).toBe(false)
  })

  it('keeps a saved token across a URL change, but never carries the local token to a new URL', () => {
    const local = setup().config
    expect(local.draftConfig({ url: DEFAULT_GATEWAY_URL, token: { kind: 'keep' } }).token).toBe(
      LOCAL_TOKEN,
    )
    expect(local.draftConfig({ url: REMOTE, token: { kind: 'keep' } }).token).toBeUndefined()

    local.save({ url: REMOTE, token: { kind: 'replace', value: SAVED_TOKEN } })
    local.save({ url: 'wss://other.example.com', token: { kind: 'keep' } })
    expect(local.current().token).toBe(SAVED_TOKEN)
  })

  it('rejects a non-WebSocket URL and a token it cannot encrypt', () => {
    expect(
      setup().config.save({ url: 'http://gateway.example.com', token: { kind: 'keep' } }),
    ).toEqual({
      ok: false,
      error: expect.stringContaining('ws://') as string,
    })
    const insecure = setup({ secrets: fakeSecrets(false) })
    expect(
      insecure.config.save({ url: REMOTE, token: { kind: 'replace', value: SAVED_TOKEN } }),
    ).toMatchObject({ ok: false })
    expect(insecure.file.text).toBeNull()
    expect(insecure.config.view().canSaveToken).toBe(false)
  })

  it('notifies for a reconnect on every save and pushes status changes to the view', () => {
    const { config } = setup()
    const reconnect = vi.fn()
    const views = vi.fn()
    config.onConfigChange(reconnect)
    config.onViewChange(views)

    config.save({ url: REMOTE, token: { kind: 'replace', value: SAVED_TOKEN } })
    config.save({ url: REMOTE, token: { kind: 'keep' } })
    config.setStatus({ kind: 'connected', serverVersion: '2026.11.3' })

    expect(reconnect).toHaveBeenCalledTimes(2)
    expect(views).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: { kind: 'connected', serverVersion: '2026.11.3' } }),
    )
    expect(JSON.stringify(views.mock.calls)).not.toContain(SAVED_TOKEN)
  })

  it('ignores a corrupt settings file', () => {
    expect(setup({ file: memoryFile('{ not json') }).config.current().source).toBe('local-openclaw')
  })
})
