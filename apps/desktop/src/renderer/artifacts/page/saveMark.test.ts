import { describe, expect, it } from 'vitest'
import { saveMarkLabel, saveMarkName } from './saveMark'

describe('save mark', () => {
  it('says Saving… while the change is only on this device', () => {
    expect(saveMarkLabel({ offline: false, pending: 1, level: 'device' })).toBe('Saving…')
    expect(saveMarkLabel({ offline: false, pending: 0, level: 'device' })).toBe('Saving…')
  })

  it('says Saved once the server has the document, including after a backup', () => {
    expect(saveMarkLabel({ offline: false, pending: 0, level: 'server' })).toBe('Saved')
    expect(saveMarkLabel({ offline: false, pending: 0, level: 'backed-up' })).toBe('Saved')
  })

  it('says Offline when the server cannot be reached', () => {
    expect(saveMarkLabel({ offline: true, pending: 2, level: 'device' })).toBe('Offline')
    expect(saveMarkName('Offline')).toBe('offline')
    expect(saveMarkName('Saving…')).toBe('saving')
    expect(saveMarkName('Saved')).toBe('saved')
  })
})
