import { pairResponse, parse } from '@chaeyn/maru-protocol'

export type PairInput = {
  /** The server's WebSocket address; `/pair` is on the same host and port. */
  url: string
  code: string
  publicKey: string
  name: string
  headers: Record<string, string> | undefined
  fetch: (url: string, init: RequestInit) => Promise<Response>
}

export type PairOutcome = { ok: true; device: string } | { ok: false; error: string }

/** `ws://host/x` → `http://host/pair`, `wss://` → `https://`. */
export function pairUrl(url: string): string {
  const parsed = new URL(url)
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:'
  parsed.pathname = '/pair'
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

const STATUS_ERRORS: Record<number, string> = {
  401: 'The pairing code is unknown, used, or expired. Run maru device pair on the server for a new one.',
  409: 'This device is already paired with the server. Revoke it there with maru device revoke, then pair again.',
}

/** `POST /pair` with a one-time code and this device's public key (spec 0027 §2.9). */
export async function pairWithServer(input: PairInput): Promise<PairOutcome> {
  let response: Response
  try {
    response = await input.fetch(pairUrl(input.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...input.headers },
      body: JSON.stringify({ code: input.code, publicKey: input.publicKey, name: input.name }),
      redirect: 'manual',
    })
  } catch (error) {
    return {
      ok: false,
      error: `Could not reach the server: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (!response.ok) {
    const known = STATUS_ERRORS[response.status]
    if (known) return { ok: false, error: known }
    if (response.status === 403 || (response.status >= 300 && response.status < 400)) {
      return {
        ok: false,
        error: `The server answered HTTP ${String(response.status)}. If it is behind Cloudflare Access, check the service token in the Gateway settings above.`,
      }
    }
    return { ok: false, error: `Pairing failed with HTTP ${String(response.status)}.` }
  }
  const body: unknown = await response.json().catch(() => null)
  const parsed = parse(pairResponse, body)
  if (!parsed.ok)
    return { ok: false, error: 'The server answered pairing with an unexpected body.' }
  return { ok: true, device: parsed.value.device }
}
