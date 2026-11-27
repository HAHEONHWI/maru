import { connectors } from '../../shared/i18n/messages/connectors'
import type { AppStore } from './connect-apps'

export const CONNECT_APPS_EMPTY_MESSAGE = connectors.en['connectors.apps.empty']

export function connectStoreEmpty(store: AppStore): boolean {
  return store.sections.length === 0
}
