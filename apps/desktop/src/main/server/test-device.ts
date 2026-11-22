import { generateKeyPairSync, sign } from 'node:crypto'

export type TestDevice = { publicKey: string; sign(text: string): string }

export function testDevice(): TestDevice {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' })
  return {
    publicKey: jwk.x ?? '',
    sign: (text) => sign(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url'),
  }
}
