import type { RunControl } from '../../shared/runs'

/** Pane widths at or below this use compact chrome (min pane width is 240). */
export const WATCHING_PILL_COMPACT_MAX_PX = 280

export type WatchingPillDensity = 'full' | 'compact'

export function watchingPillDensity(paneWidthPx: number): WatchingPillDensity {
  return paneWidthPx <= WATCHING_PILL_COMPACT_MAX_PX ? 'compact' : 'full'
}

export function watchingPillLabels(control: RunControl, density: WatchingPillDensity) {
  const watching = control === 'watching'
  return {
    stateName: watching ? 'Watching' : 'You have control',
    /** Visible state text; null hides it (icon + accessible name remain). */
    stateVisible: density === 'full' ? (watching ? 'Watching' : 'You have control') : null,
    actionName: watching ? 'Take control' : 'Release',
    /** Visible action text; may shorten in a narrow pane. */
    actionVisible: watching ? (density === 'full' ? 'Take control' : 'Control') : 'Release',
  }
}
