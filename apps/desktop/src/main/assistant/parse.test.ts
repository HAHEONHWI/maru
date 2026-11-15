import { describe, expect, it } from 'vitest'
import {
  parseAgentFrame,
  parseAgents,
  parseHistory,
  parseMessage,
  parseRoutines,
  parseSendInput,
  parseSessionChange,
  parseSessionMessage,
  parseSessions,
  toConnection,
} from './parse'

describe('parseAgents', () => {
  it('prefers the identity name and emoji and marks the default agent', () => {
    const agents = parseAgents({
      defaultId: 'chief',
      agents: [
        { id: 'chief', name: 'chief', identity: { name: 'Chief', emoji: '🧭' } },
        { id: 'study', name: 'Study' },
        { name: 'missing id' },
      ],
    })
    expect(agents).toEqual([
      { id: 'chief', name: 'Chief', emoji: '🧭', isDefault: true },
      { id: 'study', name: 'Study', emoji: null, isDefault: false },
    ])
  })
})

describe('parseSessions', () => {
  it('reads title, preview, run state, unread, and attention from sessions.list rows', () => {
    const sessions = parseSessions({
      sessions: [
        {
          key: 'agent:chief:desk',
          agentId: 'chief',
          label: 'Desk',
          derivedTitle: 'ignored',
          lastMessagePreview: 'last words',
          updatedAt: 20,
          unread: true,
          hasActiveRun: true,
          status: 'running',
          agentStatus: { note: 'needs approval', attention: 'hand', expiresAt: 99 },
        },
        {
          key: 'agent:chief:notes',
          agentId: 'chief',
          derivedTitle: 'Notes',
          updatedAt: 10,
          unread: false,
          hasActiveRun: false,
          status: 'failed',
        },
        { key: 'agent:study:plain', updatedAt: 5 },
        { key: 'agent:chief:old', agentId: 'chief', archived: true },
      ],
    })
    expect(sessions).toEqual([
      {
        key: 'agent:chief:desk',
        agentId: 'chief',
        title: 'Desk',
        preview: 'last words',
        updatedAt: 20,
        unread: true,
        running: true,
        attention: 'needs-user',
        failed: false,
      },
      {
        key: 'agent:chief:notes',
        agentId: 'chief',
        title: 'Notes',
        preview: '',
        updatedAt: 10,
        unread: false,
        running: false,
        attention: null,
        failed: true,
      },
      {
        key: 'agent:study:plain',
        agentId: 'study',
        title: null,
        preview: '',
        updatedAt: 5,
        unread: false,
        running: false,
        attention: null,
        failed: false,
      },
    ])
  })
})

describe('parseSessionChange', () => {
  it('keeps only the fields a partial sessions.changed frame carries', () => {
    const change = parseSessionChange({
      sessionKey: 'agent:chief:desk',
      agentId: 'chief',
      reason: 'activity-summary',
      unread: true,
      agentStatus: null,
      label: null,
      displayName: null,
      session: { key: 'agent:chief:desk', unread: true },
    })
    expect(change).toEqual({
      kind: 'updated',
      key: 'agent:chief:desk',
      agentId: 'chief',
      fields: { unread: true, attention: null },
    })
  })

  it('reads the run flag from the top-level frame over the embedded row', () => {
    const change = parseSessionChange({
      sessionKey: 'agent:chief:desk',
      hasActiveRun: false,
      status: 'done',
      session: { hasActiveRun: true, status: 'running' },
    })
    expect(change).toMatchObject({ agentId: 'chief', fields: { running: false, failed: false } })
  })

  it('reports deletes and archives as removals', () => {
    expect(parseSessionChange({ sessionKey: 'agent:chief:desk', reason: 'delete' })).toEqual({
      kind: 'removed',
      key: 'agent:chief:desk',
    })
    expect(parseSessionChange({ sessionKey: 'agent:chief:desk', archived: true })).toEqual({
      kind: 'removed',
      key: 'agent:chief:desk',
    })
  })
})

describe('parseHistory', () => {
  it('keeps user and assistant text, attachments, and errors and drops tool traffic', () => {
    const messages = parseHistory({
      messages: [
        { role: 'user', content: 'hello', timestamp: 1, __openclaw: { id: 'm1' } },
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 't1', name: 'exec' }],
          timestamp: 2,
          __openclaw: { id: 'm2' },
        },
        { role: 'toolResult', content: [{ type: 'text', text: 'output' }], timestamp: 3 },
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'part one, ' },
            { type: 'toolCall', id: 't2', name: 'exec' },
            { type: 'text', text: 'part two' },
          ],
          stopReason: 'stop',
          timestamp: 4,
          __openclaw: { id: 'm4' },
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'see this' },
            { type: 'image', mimeType: 'image/png', fileName: 'shot.png', sizeBytes: 10 },
          ],
          timestamp: 5,
          __openclaw: { id: 'm5' },
        },
        {
          role: 'assistant',
          content: [{ type: 'text', text: 'it broke' }],
          stopReason: 'error',
          timestamp: 6,
          __openclaw: { id: 'm6' },
        },
      ],
    })
    expect(messages).toEqual([
      { id: 'm1', role: 'user', text: 'hello', timestamp: 1, attachments: [], error: false },
      {
        id: 'm4',
        role: 'assistant',
        text: 'part one, part two',
        timestamp: 4,
        attachments: [],
        error: false,
      },
      {
        id: 'm5',
        role: 'user',
        text: 'see this',
        timestamp: 5,
        attachments: [{ name: 'shot.png', mimeType: 'image/png', size: 10 }],
        error: false,
      },
      { id: 'm6', role: 'assistant', text: 'it broke', timestamp: 6, attachments: [], error: true },
    ])
  })
})

describe('parseMessage with stored files', () => {
  it('turns Gateway media notes into attachments and hides the inlined file body', () => {
    const stored = [
      '[media attached: 2 files]',
      '[media attached 1/2: media://inbound/notes---1a2b.txt (text/plain) "notes.txt"]',
      '[media attached 2/2: media://inbound/plan---3c4d.pdf (application/pdf) "plan \\"v2\\".pdf"]',
      'please summarize',
      '[media attached: media://inbound/notes---1a2b.txt]',
      '<file name="notes.txt" mime="text/plain">',
      'secret body that the model reads',
      '</file>',
    ].join('\n')
    expect(
      parseMessage({ role: 'user', content: stored, timestamp: 1, __openclaw: { id: 'u1' } }),
    ).toEqual({
      id: 'u1',
      role: 'user',
      text: 'please summarize',
      timestamp: 1,
      attachments: [
        { name: 'notes.txt', mimeType: 'text/plain', size: 0 },
        { name: 'plan "v2".pdf', mimeType: 'application/pdf', size: 0 },
      ],
      error: false,
    })
  })

  it('prefers the structured media list and does not count a file twice', () => {
    const message = parseMessage({
      role: 'user',
      content: 'see file\n[media attached: media://inbound/a---1.txt (text/plain) "a.txt"]',
      timestamp: 2,
      __openclaw: {
        id: 'u2',
        media: [
          {
            url: 'media://inbound/a---1.txt',
            contentType: 'text/plain',
            kind: 'document',
            fileName: 'a.txt',
            sizeBytes: 21,
          },
        ],
      },
    })
    expect(message).toMatchObject({
      text: 'see file',
      attachments: [{ name: 'a.txt', mimeType: 'text/plain', size: 21 }],
    })
  })

  it('leaves assistant text that mentions a media note alone', () => {
    const text = '[media attached: media://inbound/x.txt]'
    expect(parseMessage({ role: 'assistant', content: text })?.text).toBe(text)
  })
})

describe('parseSessionMessage', () => {
  it('falls back to the envelope message id', () => {
    expect(
      parseSessionMessage({
        sessionKey: 'agent:chief:desk',
        messageId: 'env-1',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }], timestamp: 3 },
      }),
    ).toEqual({
      sessionKey: 'agent:chief:desk',
      message: {
        id: 'env-1',
        role: 'assistant',
        text: 'hi',
        timestamp: 3,
        attachments: [],
        error: false,
      },
    })
  })
})

describe('parseRoutines', () => {
  it('reads schedule state from the job or its state block', () => {
    const routines = parseRoutines({
      jobs: [
        {
          id: 'job-1',
          name: 'morning',
          displayName: 'Morning briefing',
          agentId: 'brief',
          enabled: true,
          nextRunAtMs: 100,
          lastRunStatus: 'ok',
        },
        {
          id: 'job-2',
          name: 'weekly',
          effectiveAgentId: 'chief',
          enabled: false,
          state: { nextRunAtMs: 200, lastRunStatus: 'weird' },
        },
      ],
    })
    expect(routines).toEqual([
      {
        id: 'job-1',
        name: 'Morning briefing',
        agentId: 'brief',
        enabled: true,
        nextRunAt: 100,
        lastStatus: 'ok',
      },
      {
        id: 'job-2',
        name: 'weekly',
        agentId: 'chief',
        enabled: false,
        nextRunAt: 200,
        lastStatus: null,
      },
    ])
  })
})

describe('parseAgentFrame', () => {
  const frame = (stream: string, data: unknown) =>
    parseAgentFrame({ runId: 'r1', sessionKey: 'agent:chief:desk', stream, data })

  it('uses the title of a starting tool item as progress', () => {
    expect(frame('item', { phase: 'start', title: 'Exec date', name: 'exec' })).toEqual({
      runId: 'r1',
      sessionKey: 'agent:chief:desk',
      agentId: null,
      progress: 'Exec date',
    })
  })

  it('reports no progress for finished items or lifecycle frames', () => {
    expect(frame('item', { phase: 'end', title: 'Exec date' })?.progress).toBeNull()
    expect(frame('lifecycle', { phase: 'start' })?.progress).toBeNull()
  })
})

describe('parseSendInput', () => {
  it('accepts text with byte attachments and rejects other file shapes', () => {
    const file = { name: 'a.txt', mimeType: 'text/plain', data: new Uint8Array([104, 105]) }
    expect(parseSendInput({ sessionKey: 'agent:chief:desk', text: 'hi', files: [file] })).toEqual({
      sessionKey: 'agent:chief:desk',
      text: 'hi',
      files: [file],
    })
    expect(
      parseSendInput({
        sessionKey: 'agent:chief:desk',
        text: 'hi',
        files: [{ ...file, data: 'aGk=' }],
      }),
    ).toBeNull()
    expect(parseSendInput({ sessionKey: '', text: 'hi', files: [] })).toBeNull()
  })
})

describe('toConnection', () => {
  it('surfaces the pause detail code as the unavailable reason', () => {
    expect(
      toConnection({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'x' }),
    ).toEqual({ kind: 'unavailable', reason: 'AUTH_TOKEN_MISMATCH' })
  })
})
