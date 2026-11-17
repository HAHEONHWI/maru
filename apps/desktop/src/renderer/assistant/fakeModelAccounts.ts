import type {
  ModelAccountsApi,
  ModelAccountsView,
  SetApiKeyResult,
} from '../../shared/model-accounts'
import { DEFAULT_PROVIDER_CATALOG } from '../../shared/model-accounts'

export function createFakeModelAccounts(): ModelAccountsApi {
  let view: ModelAccountsView = {
    connected: true,
    access: { canManage: true },
    providers: [
      {
        provider: 'anthropic',
        displayName: 'Anthropic',
        status: 'ok',
        expiryLabel: null,
        profiles: [
          {
            profileId: 'anthropic:default',
            authType: 'api_key',
            status: 'ok',
            expiryLabel: null,
            usedByAgents: ['Chief'],
          },
        ],
        loginOptions: [{ id: 'anthropic-api-key', label: 'API key', hint: null }],
        usageSummary: null,
      },
    ],
    catalog: DEFAULT_PROVIDER_CATALOG,
    error: null,
  }

  return {
    async list() {
      return view
    },
    async setApiKey(input) {
      const profileId = `${input.provider}:default`
      view = {
        ...view,
        providers: [
          ...view.providers.filter((row) => row.provider !== input.provider),
          {
            provider: input.provider,
            displayName: input.provider,
            status: 'ok',
            expiryLabel: null,
            profiles: [
              {
                profileId,
                authType: 'api_key',
                status: 'ok',
                expiryLabel: null,
                usedByAgents: [],
              },
            ],
            loginOptions: [],
            usageSummary: null,
          },
        ],
      }
      const result: SetApiKeyResult = {
        ok: true,
        provider: input.provider,
        profileId,
        warning: null,
        probe: {
          provider: input.provider,
          status: 'ok',
          latencyMs: 12,
          error: null,
          results: [{ profileId, label: profileId, status: 'ok', error: null }],
        },
      }
      return result
    },
    async probe(input) {
      return {
        ok: true,
        probe: {
          provider: input.provider,
          status: 'ok',
          latencyMs: 8,
          error: null,
          results: [
            {
              profileId: input.profileId ?? null,
              label: input.profileId ?? input.provider,
              status: 'ok',
              error: null,
            },
          ],
        },
      }
    },
    async remove(input) {
      view = {
        ...view,
        providers: view.providers
          .map((row) => {
            if (row.provider !== input.provider) return row
            if (!input.profileIds?.length) {
              return { ...row, profiles: [], status: 'missing' as const }
            }
            const profiles = row.profiles.filter(
              (profile) => !input.profileIds?.includes(profile.profileId),
            )
            return { ...row, profiles, status: profiles.length ? row.status : ('missing' as const) }
          })
          .filter((row) => row.profiles.length > 0 || row.loginOptions.length > 0),
      }
      return {
        ok: true,
        provider: input.provider,
        removedProfiles: input.profileIds ? [...input.profileIds] : [],
      }
    },
    async loginStart() {
      return { ok: false, error: 'Sign-in is not available in the browser preview.' }
    },
    async loginNext() {
      return { ok: false, error: 'Sign-in is not available in the browser preview.' }
    },
    async loginCancel() {},
  }
}
