import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_GATEWAY_URL = 'ws://127.0.0.1:18789'

export type GatewayConfig = { url: string; token: string | undefined }

export function gatewayConfig(
  env: Record<string, string | undefined>,
  readOpenclawConfig: () => string | null,
): GatewayConfig {
  return {
    url: env['MARU_GATEWAY_URL'] || DEFAULT_GATEWAY_URL,
    token: env['OPENCLAW_GATEWAY_TOKEN'] || tokenFromOpenclawConfig(readOpenclawConfig()),
  }
}

function tokenFromOpenclawConfig(text: string | null): string | undefined {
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
