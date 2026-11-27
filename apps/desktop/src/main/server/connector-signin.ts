import { clientMetadataUrl, reportedAccount, signInConnector } from '@chaeyn/maru-sign-in'
import type { ConnectorSignIn } from './connectors'

export type DesktopSignInDeps = {
  open: (url: string) => Promise<boolean>
  fetch?: typeof fetch
  env?: NodeJS.ProcessEnv
  now?: () => Date
  timeoutMs?: number
}

export function desktopConnectorSignIn(deps: DesktopSignInDeps): ConnectorSignIn {
  return async (input) => {
    const signed = await signInConnector({
      serverUrl: input.serverUrl,
      fetch: deps.fetch ?? fetch,
      now: deps.now?.() ?? new Date(),
      clientMetadataUrl: clientMetadataUrl(deps.env ?? process.env),
      open: deps.open,
      signal: input.signal,
      ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
      ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
      ...(input.clientSecret === undefined ? {} : { clientSecret: input.clientSecret }),
      ...(input.scope === undefined ? {} : { scope: input.scope }),
    })
    if (!signed.ok) return signed
    const credential = signed.credential
    const account = reportedAccount(credential.account)
    return {
      ok: true,
      credential: {
        issuer: credential.issuer,
        tokenEndpoint: credential.tokenEndpoint,
        clientId: credential.clientId,
        ...(credential.clientSecret === undefined ? {} : { clientSecret: credential.clientSecret }),
        accessToken: credential.accessToken,
        refreshToken: credential.refreshToken,
        expiresAt: credential.expiresAt,
        scopes: [...credential.scopes],
        resource: credential.resource,
        ...(account === null ? {} : { account }),
      },
    }
  }
}
