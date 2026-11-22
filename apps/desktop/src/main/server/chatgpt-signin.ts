import { CHATGPT_ISSUER, readOrCreateHostId, signInWithChatGpt } from '@chaeyn/maru-sign-in'
import type { ChatGptSignIn } from './accounts'

export const SIGN_IN_HOST_ID_FILE = 'signin-host-id'

export type DesktopChatGptSignInDeps = {
  hostIdPath: string
  open: (url: string) => Promise<boolean>
  fetch?: typeof fetch
  issuer?: string
  now?: () => Date
  timeoutMs?: number
}

export function desktopChatGptSignIn(deps: DesktopChatGptSignInDeps): ChatGptSignIn {
  return async (input) =>
    signInWithChatGpt({
      fetch: deps.fetch ?? fetch,
      issuer: deps.issuer ?? CHATGPT_ISSUER,
      hostId: await readOrCreateHostId(deps.hostIdPath),
      open: deps.open,
      now: deps.now?.() ?? new Date(),
      signal: input.signal,
      ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
      ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
    })
}
