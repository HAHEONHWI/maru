import type { RunControl } from '../../shared/runs'

export const WATCHING_PILL_COMPACT_MAX_PX = 280

export type WatchingPillDensity = 'full' | 'compact'

export function watchingPillDensity(paneWidthPx: number): WatchingPillDensity {
  return paneWidthPx <= WATCHING_PILL_COMPACT_MAX_PX ? 'compact' : 'full'
}

export function watchingPillLabels(control: RunControl, density: WatchingPillDensity) {
  const watching = control === 'watching'
  return {
    stateName: watching ? 'Watching' : 'You have control',
    stateVisible: density === 'full' ? (watching ? 'Watching' : 'You have control') : null,
    actionName: watching ? 'Take control' : 'Release',
    actionVisible: watching ? (density === 'full' ? 'Take control' : 'Control') : 'Release',
  }
}
