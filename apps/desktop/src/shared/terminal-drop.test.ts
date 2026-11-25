import { describe, expect, it } from 'vitest'
import { overLimitReason } from './terminal-drop'

describe('overLimitReason', () => {
  it('names one file and several files the way chat attachments do', () => {
    expect(overLimitReason(['scan.pdf'])).toBe('scan.pdf is over the 20.0 MB limit.')
    expect(overLimitReason(['a.pdf', 'b.pdf'])).toBe('a.pdf, b.pdf are over the 20.0 MB limit.')
  })
})
