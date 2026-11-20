import { describe, expect, it } from 'vitest'
import { parseSendInput } from './inputs'
import { parseControlsTarget, parseSettingsPatch } from './controls'

describe('settings patch from the renderer', () => {
  it('accepts known fields and null to clear an override', () => {
    expect(parseSettingsPatch({ model: 'acme/model-a', permissionMode: null })).toEqual({
      model: 'acme/model-a',
      permissionMode: null,
    })
  })

  it.each([
    [{}],
    [{ sandboxMode: 'off' }],
    [{ permissionMode: 'everything' }],
    [{ thinkingLevel: '' }],
    [{ model: 3 }],
    ['model'],
  ])('rejects %j', (raw) => {
    expect(parseSettingsPatch(raw)).toBeNull()
  })
})

describe('send input', () => {
  const base = { sessionKey: 'agent:chief:new', text: 'hi', files: [] }

  it('keeps the reply and edit targets and rejects a file without bytes', () => {
    expect(parseSendInput({ ...base, replyToId: 'm1', replaceId: 'm2' })).toEqual({
      ...base,
      replyToId: 'm1',
      replaceId: 'm2',
    })
    expect(parseSendInput({ ...base, files: [{ name: 'a', mimeType: 'text/plain' }] })).toBeNull()
  })
})

describe('controls target', () => {
  it('needs an agent and takes a session key or null for a new chat', () => {
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: null })).toEqual({
      agentId: 'chief',
      sessionKey: null,
    })
    expect(parseControlsTarget({ agentId: 'chief', sessionKey: '' })).toBeNull()
    expect(parseControlsTarget({ sessionKey: 'agent:chief:x' })).toBeNull()
  })
})
