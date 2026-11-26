import type { AppStore } from './connect-apps'

export const CONNECT_APPS_EMPTY_MESSAGE = 'Nothing to connect here.'

export function connectStoreEmpty(store: AppStore): boolean {
  return store.sections.length === 0
}
