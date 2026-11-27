import type { RunControl } from '../../shared/runs'
import { t } from '../i18n'

export const WATCHING_PILL_COMPACT_MAX_PX = 280

export type WatchingPillDensity = 'full' | 'compact'

export function watchingPillDensity(paneWidthPx: number): WatchingPillDensity {
  return paneWidthPx <= WATCHING_PILL_COMPACT_MAX_PX ? 'compact' : 'full'
}

export function watchingPillLabels(control: RunControl, density: WatchingPillDensity) {
  const watching = control === 'watching'
  const state = watching ? t('workspace.watching') : t('workspace.youHaveControl')
  const action = watching ? t('workspace.takeControl') : t('workspace.release')
  return {
    stateName: state,
    stateVisible: density === 'full' ? state : null,
    actionName: action,
    actionVisible: watching && density !== 'full' ? t('workspace.control') : action,
  }
}
