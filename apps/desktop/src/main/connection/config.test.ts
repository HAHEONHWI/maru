import { describe, expect, it } from 'vitest'
import { cloudflareAccessHeaders, loadCloudflareAccess, type SecretBox } from './config'

const CF_ID = 'cf-client-id.access'
const CF_SECRET = 'cf-client-secret-value'

function fakeSecrets(available = true): SecretBox {
  return {
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (plain) => Buffer.from(`sealed:${[...plain].reverse().join('')}`),
    decryptStringAsync: async (sealed) => {
      const text = sealed.toString()
      if (!text.startsWith('sealed:')) throw new Error('not sealed here')
      return { result: [...text.replace(/^sealed:/, '')].reverse().join('') }
    },
  }
}

const seal = (plain: string) =>
  Buffer.from(`sealed:${[...plain].reverse().join('')}`).toString('base64')

const file = (text: string | null) => ({ read: () => text, write: () => undefined })

const saved = (fields: Record<string, unknown>) =>
  JSON.stringify({ version: 1, url: 'wss://gateway.example.com', token: null, ...fields })

describe('loadCloudflareAccess', () => {
  it('reads the sealed service token saved with the old connection settings', async () => {
    const access = await loadCloudflareAccess({
      file: file(saved({ cfAccessClientId: seal(CF_ID), cfAccessClientSecret: seal(CF_SECRET) })),
      secrets: fakeSecrets(),
      env: { MARU_CF_ACCESS_CLIENT_ID: 'env-id', MARU_CF_ACCESS_CLIENT_SECRET: 'env-secret' },
    })
    expect(access).toEqual({ clientId: CF_ID, clientSecret: CF_SECRET })
  })

  it('uses the environment when nothing is saved', async () => {
    const env = { MARU_CF_ACCESS_CLIENT_ID: ' env-id ', MARU_CF_ACCESS_CLIENT_SECRET: 'env-secret' }
    for (const text of [null, saved({}), '{not json']) {
      expect(
        await loadCloudflareAccess({
          file: file(text),
          secrets: fakeSecrets(),
          env,
          log: () => undefined,
        }),
      ).toEqual({ clientId: 'env-id', clientSecret: 'env-secret' })
    }
    expect(
      await loadCloudflareAccess({
        file: file(null),
        secrets: fakeSecrets(),
        env: { MARU_CF_ACCESS_CLIENT_ID: 'env-id' },
      }),
    ).toBeUndefined()
  })

  it('has no token when a saved half is missing, cannot be decrypted, or storage is off', async () => {
    const logs: string[] = []
    const log = (message: string) => logs.push(message)
    const env = {}
    expect(
      await loadCloudflareAccess({
        file: file(saved({ cfAccessClientId: seal(CF_ID) })),
        secrets: fakeSecrets(),
        env,
      }),
    ).toBeUndefined()
    expect(
      await loadCloudflareAccess({
        file: file(saved({ cfAccessClientId: 'garbage', cfAccessClientSecret: seal(CF_SECRET) })),
        secrets: fakeSecrets(),
        env,
        log,
      }),
    ).toBeUndefined()
    expect(
      await loadCloudflareAccess({
        file: file(saved({ cfAccessClientId: seal(CF_ID), cfAccessClientSecret: seal(CF_SECRET) })),
        secrets: fakeSecrets(false),
        env,
        log,
      }),
    ).toBeUndefined()
    expect(logs).toHaveLength(2)
  })
})

describe('cloudflareAccessHeaders', () => {
  const access = { clientId: CF_ID, clientSecret: CF_SECRET }

  it('sends the service token only to a remote wss address', () => {
    expect(cloudflareAccessHeaders('wss://maru.example.com', access)).toEqual({
      'CF-Access-Client-Id': CF_ID,
      'CF-Access-Client-Secret': CF_SECRET,
    })
    expect(cloudflareAccessHeaders('ws://maru.example.com', access)).toBeUndefined()
    expect(cloudflareAccessHeaders('wss://127.0.0.1:8443', access)).toBeUndefined()
    expect(cloudflareAccessHeaders('wss://localhost', access)).toBeUndefined()
    expect(cloudflareAccessHeaders('not a url', access)).toBeUndefined()
    expect(cloudflareAccessHeaders('wss://maru.example.com', undefined)).toBeUndefined()
  })
})
