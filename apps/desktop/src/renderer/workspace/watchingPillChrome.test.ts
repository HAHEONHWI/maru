import { describe, expect, it } from 'vitest'
import {
  WATCHING_PILL_COMPACT_MAX_PX,
  watchingPillDensity,
  watchingPillLabels,
} from './watchingPillChrome'

describe('watchingPillDensity', () => {
  it('uses compact chrome at the minimum pane width', () => {
    expect(watchingPillDensity(240)).toBe('compact')
    expect(watchingPillDensity(WATCHING_PILL_COMPACT_MAX_PX)).toBe('compact')
  })

  it('keeps full chrome once the pane is wider than the compact max', () => {
    expect(watchingPillDensity(WATCHING_PILL_COMPACT_MAX_PX + 1)).toBe('full')
    expect(watchingPillDensity(480)).toBe('full')
  })
})

describe('watchingPillLabels', () => {
  it('shows the full Watching / Take control copy in a wide pane', () => {
    expect(watchingPillLabels('watching', 'full')).toEqual({
      stateName: 'Watching',
      stateVisible: 'Watching',
      actionName: 'Take control',
      actionVisible: 'Take control',
    })
  })

  it('shortens the action in a narrow pane and keeps the accessible name', () => {
    expect(watchingPillLabels('watching', 'compact')).toEqual({
      stateName: 'Watching',
      stateVisible: null,
      actionName: 'Take control',
      actionVisible: 'Control',
    })
  })

  it('hides the long control state text when compact and keeps Release', () => {
    expect(watchingPillLabels('control', 'compact')).toEqual({
      stateName: 'You have control',
      stateVisible: null,
      actionName: 'Release',
      actionVisible: 'Release',
    })
  })
})
