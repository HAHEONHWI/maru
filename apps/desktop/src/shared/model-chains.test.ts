import { describe, expect, it } from 'vitest'
import { parseSaveModelChainInput } from './model-chains'

const chain = {
  agentId: 'scout',
  primary: 'work/claude-sonnet',
  fallbacks: ['work/claude-haiku'],
}

describe('parseSaveModelChainInput', () => {
  it('omits effort when the field is absent', () => {
    expect(parseSaveModelChainInput(chain)).toEqual({ ok: true, input: chain })
  })

  it('keeps a string effort and a null effort', () => {
    expect(parseSaveModelChainInput({ ...chain, effort: 'medium' })).toEqual({
      ok: true,
      input: { ...chain, effort: 'medium' },
    })
    expect(parseSaveModelChainInput({ ...chain, effort: null })).toEqual({
      ok: true,
      input: { ...chain, effort: null },
    })
  })

  it('rejects an effort that is not a short string', () => {
    expect(parseSaveModelChainInput({ ...chain, effort: '' })).toEqual({
      ok: false,
      error: 'Pick an effort',
    })
    expect(parseSaveModelChainInput({ ...chain, effort: 1 })).toEqual({
      ok: false,
      error: 'Pick an effort',
    })
  })
})
