import { describe, expect, it } from 'vitest'
import {
  formatGatewayError,
  parseAgentFrame,
  parseAgents,
  parseHistory,
  parseMessage,
  parseReactInput,
  parseReactionList,
  parseReactionSet,
  parseRewindAttachments,
  parseRoutineRunSessionKey,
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
      { id: 'chief', name: 'Chief', emoji: '🧭', title: null, isDefault: true },
      { id: 'study', name: 'Study', emoji: null, title: null, isDefault: false },
    ])
  })

  it('reads the short role line from identity.theme', () => {
    expect(
      parseAgents({
        defaultId: 'chief',
        agents: [{ id: 'chief', identity: { name: 'Chief', theme: 'Chief of Staff' } }],
      }),
    ).toEqual([
      { id: 'chief', name: 'Chief', emoji: null, title: 'Chief of Staff', isDefault: true },
    ])
  })
})

describe('parseHistory group posts', () => {
  it('keeps the raw preamble in transcript message text', () => {
    const group = [
      '[Maru group: Desk]',
      'You are the coordinator for this group chat.',
      'Members (coordinator first):',
      '- chief (Chief) [coordinator]',
      'User message:',
      'Plan the launch.',
    ].join('\n')
    const direct = [
      '[Maru group direct: group-desk post=p1]',
      'The user addressed you by name in the group chat "Desk".',
      'Members:',
      '- chief (Chief)',
      'User message:',
      'Ask Scout for sources.',
    ].join('\n')
    const [groupMessage, directMessage] = parseHistory({
      messages: [
        { role: 'user', content: group, timestamp: 1, __openclaw: { id: 'g1' } },
        { role: 'user', content: direct, timestamp: 2, __openclaw: { id: 'd1' } },
      ],
    })
    expect(groupMessage?.text).toBe(group)
    expect(directMessage?.text).toBe(direct)
  })
})

describe('parseSessions', () => {
  it('sanitizes cron lastMessagePreview into Nothing new and drops cron titles', () => {
    expect(
      parseSessions({
        sessions: [
          {
            key: 'agent:brief:cron:job-1',
            agentId: 'brief',
            label: '[cron:job-1 Morning] wake prompt…',
            lastMessagePreview: '[cron:job-1 maru-brief-new-tasks] maru-brief 스킬을 먼저 읽고 …',
            updatedAt: 1,
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        key: 'agent:brief:cron:job-1',
        title: null,
        preview: 'Nothing new',
      }),
    ])
  })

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
    const plain = {
      parentKey: null,
      model: null,
      startedAt: null,
      endedAt: null,
      unreadReplies: 0,
      readThrough: null,
    }
    expect(sessions).toEqual([
      {
        ...plain,
        key: 'agent:chief:desk',
        agentId: 'chief',
        title: 'Desk',
        preview: 'last words',
        updatedAt: 20,
        unread: true,
        running: true,
        attention: 'needs-user',
        outcome: null,
      },
      {
        ...plain,
        key: 'agent:chief:notes',
        agentId: 'chief',
        title: 'Notes',
        preview: '',
        updatedAt: 10,
        unread: false,
        running: false,
        attention: null,
        outcome: 'error',
        endedAt: 10,
      },
      {
        ...plain,
        key: 'agent:study:plain',
        agentId: 'study',
        title: null,
        preview: '',
        updatedAt: 5,
        unread: false,
        running: false,
        attention: null,
        outcome: null,
      },
    ])
  })

  it('reads the parent, model, run window, and outcome of spawned child rows', () => {
    const [child, killed] = parseSessions({
      sessions: [
        {
          key: 'agent:test:subagent:1',
          spawnedBy: 'agent:test:main',
          parentSessionKey: 'agent:test:main',
          label: 'pong-check',
          displayName: 'pong-check',
          model: 'model-a',
          status: 'done',
          startedAt: 100,
          endedAt: 160,
          updatedAt: 161,
        },
        {
          key: 'agent:test:subagent:2',
          parentSessionKey: 'agent:test:main',
          displayName: 'long-task',
          status: 'killed',
        },
      ],
    })
    expect(child).toMatchObject({
      agentId: 'test',
      parentKey: 'agent:test:main',
      title: 'pong-check',
      model: 'model-a',
      running: false,
      outcome: 'done',
      startedAt: 100,
      endedAt: 160,
    })
    expect(killed).toMatchObject({
      parentKey: 'agent:test:main',
      title: 'long-task',
      outcome: 'aborted',
    })
  })

  it('derives the end of a finished child row that omits endedAt', () => {
    const [timed, untimed, running] = parseSessions({
      sessions: [
        {
          key: 'agent:test:subagent:1',
          spawnedBy: 'agent:test:main',
          status: 'done',
          startedAt: 100,
          runtimeMs: 40,
          updatedAt: 900,
        },
        {
          key: 'agent:test:subagent:2',
          spawnedBy: 'agent:test:main',
          status: 'failed',
          startedAt: 100,
          updatedAt: 300,
        },
        {
          key: 'agent:test:subagent:3',
          spawnedBy: 'agent:test:main',
          status: 'running',
          startedAt: 100,
          updatedAt: 300,
        },
      ],
    })
    expect(timed?.endedAt).toBe(140)
    expect(untimed?.endedAt).toBe(300)
    expect(running?.endedAt).toBeNull()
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
    expect(change).toMatchObject({ agentId: 'chief', fields: { running: false, outcome: 'done' } })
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
  it('keeps user and assistant text, attachments, and errors', () => {
    const messages = parseHistory({
      messages: [
        { role: 'user', content: 'hello', timestamp: 1, __openclaw: { id: 'm1' } },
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
      {
        id: 'm1',
        role: 'user',
        text: 'hello',
        timestamp: 1,
        attachments: [],
        error: false,
        tool: null,
      },
      {
        id: 'm5',
        role: 'user',
        text: 'see this',
        timestamp: 5,
        attachments: [{ name: 'shot.png', mimeType: 'image/png', size: 10 }],
        error: false,
        tool: null,
      },
      {
        id: 'm6',
        role: 'assistant',
        text: 'it broke',
        timestamp: 6,
        attachments: [],
        error: true,
        tool: null,
      },
    ])
  })

  it('keeps an empty assistant entry the model failed to produce, with its error and model', () => {
    const messages = parseHistory({
      messages: [
        { role: 'user', content: 'hello', timestamp: 1, __openclaw: { id: 'm1' } },
        {
          role: 'assistant',
          content: [],
          stopReason: 'error',
          errorMessage: '529 overloaded_error: Overloaded',
          provider: 'anthropic',
          model: 'claude-test',
          timestamp: 2,
          __openclaw: { id: 'm2' },
        },
        {
          role: 'assistant',
          content: [],
          stopReason: 'error',
          timestamp: 3,
          __openclaw: { id: 'm3' },
        },
        { role: 'assistant', content: [], stopReason: 'stop', timestamp: 4 },
      ],
    })
    expect(messages.slice(1)).toEqual([
      {
        id: 'm2',
        role: 'assistant',
        text: '',
        timestamp: 2,
        attachments: [],
        error: true,
        tool: null,
        failure: { error: '529 overloaded_error: Overloaded', model: 'anthropic/claude-test' },
      },
      {
        id: 'm3',
        role: 'assistant',
        text: '',
        timestamp: 3,
        attachments: [],
        error: true,
        tool: null,
        failure: { error: 'The model returned an error without details.', model: null },
      },
    ])
  })

  it('keeps cron provenance and display:false on scheduler user turns', () => {
    const messages = parseHistory({
      messages: [
        {
          role: 'user',
          content: '[cron:job-1 Morning briefing] Check the calendar.',
          timestamp: 1,
          display: false,
          provenance: {
            kind: 'internal_system',
            sourceTool: 'cron',
            sourcePromptPrefix: '[cron:job-1 Morning briefing]',
            jobId: 'job-1',
            runId: 'run-1',
            sourceSessionKey: 'agent:brief:cron:job-1:run:run-1',
          },
          __openclaw: { id: 'cron-u1' },
        },
        {
          role: 'assistant',
          content: 'NO_REPLY',
          timestamp: 2,
          __openclaw: { id: 'cron-a1' },
        },
      ],
    })
    expect(messages[0]).toMatchObject({
      id: 'cron-u1',
      role: 'user',
      display: false,
      provenance: {
        kind: 'internal_system',
        sourceTool: 'cron',
        sourcePromptPrefix: '[cron:job-1 Morning briefing]',
        jobId: 'job-1',
        runId: 'run-1',
        sourceSessionKey: 'agent:brief:cron:job-1:run:run-1',
      },
    })
    expect(messages[1]).toMatchObject({ id: 'cron-a1', text: 'NO_REPLY' })
  })

  it('keeps inter_session provenance including sourceRole=subagent', () => {
    const messages = parseHistory({
      messages: [
        {
          role: 'user',
          content: 'child finished',
          timestamp: 1,
          display: false,
          provenance: {
            kind: 'inter_session',
            sourceTool: 'subagent_announce',
            sourceSessionKey: 'agent:chief:subagent:worker-1',
            sourceRole: 'subagent',
            originSessionId: 'sess-child-1',
          },
          __openclaw: { id: 'sub-u1' },
        },
      ],
    })
    expect(messages[0]).toMatchObject({
      id: 'sub-u1',
      role: 'user',
      display: false,
      provenance: {
        kind: 'inter_session',
        sourceTool: 'subagent_announce',
        sourceSessionKey: 'agent:chief:subagent:worker-1',
        sourceRole: 'subagent',
        originSessionId: 'sess-child-1',
      },
    })
  })

  it('keeps a non-owner bot sender from __openclaw', () => {
    const [parsed] = parseMessage({
      role: 'user',
      content: 'Ship the notes.',
      timestamp: 1,
      __openclaw: {
        id: 'pm-1',
        senderIsOwner: false,
        senderId: 'maru-pm',
        senderName: 'Maru PM',
        senderUsername: 'maru_pm',
        senderIdentity: {
          type: 'observation',
          pluginId: null,
          accountId: null,
          senderKind: 'bot',
          id: 'maru-pm',
        },
      },
    })
    expect(parsed).toMatchObject({
      id: 'pm-1',
      role: 'user',
      text: 'Ship the notes.',
      senderIsOwner: false,
      senderId: 'maru-pm',
      senderName: 'Maru PM',
      senderKind: 'bot',
    })
  })

  it('ignores a malformed sender identity and still keeps the sender facts', () => {
    const [parsed] = parseMessage({
      role: 'user',
      content: 'hello',
      timestamp: 1,
      __openclaw: {
        id: 'h1',
        senderIsOwner: false,
        senderName: 'Ada',
        senderIdentity: { type: 'agent', senderKind: 'bot' },
      },
    })
    expect(parsed?.senderKind).toBeUndefined()
    expect(parsed).toMatchObject({ senderIsOwner: false, senderName: 'Ada' })
  })

  it('turns each tool call into a tool message paired with its separate result', () => {
    const messages = parseHistory({
      messages: [
        {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking.' },
            { type: 'toolCall', id: 't1', name: 'exec', arguments: { command: 'echo pong' } },
            { type: 'toolCall', id: 't2', name: 'read', arguments: { path: '/tmp/a.txt' } },
          ],
          timestamp: 2,
          __openclaw: { id: 'm2' },
        },
        {
          role: 'toolResult',
          toolCallId: 't1',
          content: [{ type: 'text', text: 'pong' }],
          timestamp: 3,
        },
        {
          role: 'toolResult',
          toolCallId: 't2',
          content: [{ type: 'text', text: 'no such file' }],
          isError: true,
          timestamp: 3,
        },
      ],
    })
    expect(messages).toEqual([
      {
        id: 'm2',
        role: 'assistant',
        text: 'Checking.',
        timestamp: 2,
        attachments: [],
        error: false,
        tool: null,
      },
      {
        id: 't1',
        role: 'tool',
        text: '',
        timestamp: 2,
        attachments: [],
        error: false,
        tool: { tool: 'exec', title: 'Exec echo pong', input: 'echo pong', output: 'pong' },
      },
      {
        id: 't2',
        role: 'tool',
        text: '',
        timestamp: 2,
        attachments: [],
        error: true,
        tool: {
          tool: 'read',
          title: 'Read /tmp/a.txt',
          input: '{\n  "path": "/tmp/a.txt"\n}',
          output: 'no such file',
        },
      },
    ])
  })

  it('pairs inline tool_result blocks and strips the MCP prefix from tool names', () => {
    const [message] = parseHistory({
      messages: [
        {
          role: 'assistant',
          content: [
            {
              type: 'toolcall',
              id: 't9',
              name: 'mcp__openclaw__sessions_spawn',
              arguments: { task: 'Run echo pong', label: 'pong-check' },
            },
            {
              type: 'tool_result',
              tool_use_id: 't9',
              content: [{ type: 'text', text: '{"status":"accepted"}' }],
            },
          ],
          timestamp: 4,
          __openclaw: { id: 'm4' },
        },
      ],
    })
    expect(message).toMatchObject({
      id: 't9',
      role: 'tool',
      tool: {
        tool: 'sessions_spawn',
        title: 'Sub-agent pong-check',
        output: '{"status":"accepted"}',
      },
    })
  })

  it('truncates long tool input and output', () => {
    const [message] = parseHistory({
      messages: [
        {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 't1', name: 'exec', arguments: { command: 'x'.repeat(5000) } },
            { type: 'tool_result', tool_use_id: 't1', content: 'y'.repeat(5000) },
          ],
          timestamp: 1,
        },
      ],
    })
    expect(message?.tool?.input).toBe(`${'x'.repeat(4095)}…`)
    expect(message?.tool?.output).toBe(`${'y'.repeat(4095)}…`)
    expect(message?.tool?.title).toBe(`Exec ${'x'.repeat(79)}…`)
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
    ).toEqual([
      {
        id: 'u1',
        role: 'user',
        text: 'please summarize',
        timestamp: 1,
        attachments: [
          {
            name: 'notes.txt',
            mimeType: 'text/plain',
            size: 0,
            ref: 'media://inbound/notes---1a2b.txt',
          },
          {
            name: 'plan "v2".pdf',
            mimeType: 'application/pdf',
            size: 0,
            ref: 'media://inbound/plan---3c4d.pdf',
          },
        ],
        error: false,
        tool: null,
      },
    ])
  })

  it('prefers the structured media list and does not count a file twice', () => {
    const [message] = parseMessage({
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
      attachments: [
        { name: 'a.txt', mimeType: 'text/plain', size: 21, ref: 'media://inbound/a---1.txt' },
      ],
    })
  })

  it('turns image content and http media into previewable attachments', () => {
    const [withBytes] = parseMessage({
      role: 'assistant',
      content: [
        { type: 'text', text: 'here' },
        {
          type: 'image',
          mimeType: 'image/png',
          fileName: 'chart.png',
          sizeBytes: 4,
          content: 'iVBORw0KGgo=',
          alt: 'A chart',
        },
      ],
      timestamp: 3,
      __openclaw: { id: 'a1' },
    })
    expect(withBytes?.attachments).toEqual([
      {
        name: 'chart.png',
        mimeType: 'image/png',
        size: 4,
        url: 'data:image/png;base64,iVBORw0KGgo=',
        alt: 'A chart',
      },
    ])

    const [withHttp] = parseMessage({
      role: 'user',
      content: 'photo',
      timestamp: 4,
      __openclaw: {
        id: 'u3',
        media: [
          {
            url: 'https://example.com/shot.jpg',
            contentType: 'image/jpeg',
            fileName: 'shot.jpg',
            sizeBytes: 99,
          },
        ],
      },
    })
    expect(withHttp?.attachments).toEqual([
      {
        name: 'shot.jpg',
        mimeType: 'image/jpeg',
        size: 99,
        url: 'https://example.com/shot.jpg',
      },
    ])
  })

  it('maps a user turn with image content into the fixture shape AttachmentList renders', () => {
    const [message] = parseMessage({
      role: 'user',
      content: [
        { type: 'text', text: 'what is in this shot' },
        {
          type: 'image',
          mimeType: 'image/png',
          fileName: 'shot.png',
          sizeBytes: 12,
          content: 'iVBORw0KGgo=',
          alt: 'Desk screenshot',
        },
      ],
      timestamp: 1,
      __openclaw: { id: 'u-shot' },
    })
    // Keep in sync with transcriptImageFromContent in Attachments.test.tsx.
    expect(message?.attachments).toEqual([
      {
        name: 'shot.png',
        mimeType: 'image/png',
        size: 12,
        url: 'data:image/png;base64,iVBORw0KGgo=',
        alt: 'Desk screenshot',
      },
    ])
  })

  it('leaves assistant text that mentions a media note alone', () => {
    const text = '[media attached: media://inbound/x.txt]'
    expect(parseMessage({ role: 'assistant', content: text })[0]?.text).toBe(text)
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
      messages: [
        {
          id: 'env-1',
          role: 'assistant',
          text: 'hi',
          timestamp: 3,
          attachments: [],
          error: false,
          tool: null,
        },
      ],
    })
  })
})

describe('parseRoutines', () => {
  it('keeps the schedule kind so Settings can pick the matching editor', () => {
    const [heartbeat, once, event] = parseRoutines({
      jobs: [
        { id: 'heartbeat', name: 'Heartbeat', schedule: { kind: 'every', everyMs: 1_800_000 } },
        { id: 'remind', name: 'Remind', schedule: { kind: 'at', at: '2026-11-20T05:30:00.000Z' } },
        { id: 'watch', name: 'Watch', schedule: { kind: 'event', source: 'git' } },
      ],
    })
    expect(heartbeat).toMatchObject({ scheduleKind: 'every', everyMs: 1_800_000, system: true })
    expect(once).toMatchObject({
      scheduleKind: 'at',
      atMs: Date.parse('2026-11-20T05:30:00.000Z'),
      system: false,
    })
    expect(event).toMatchObject({ scheduleKind: 'other', everyMs: null, atMs: null })
  })

  it('reads schedule state from the job or its state block', () => {
    const routines = parseRoutines({
      jobs: [
        {
          id: 'job-1',
          name: 'morning',
          displayName: 'Morning briefing',
          agentId: 'brief',
          enabled: true,
          schedule: { kind: 'cron', expr: '30 7 * * 1-5', tz: 'Asia/Seoul' },
          nextRunAtMs: 100,
          lastRunStatus: 'ok',
          sessionKey: 'agent:brief:cron:job-1',
        },
        {
          id: 'job-2',
          name: 'weekly',
          effectiveAgentId: 'chief',
          enabled: false,
          schedule: { kind: 'every', everyMs: 3_600_000 },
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
        schedule: 'Weekdays at 7:30 AM (Asia/Seoul)',
        cronExpr: '30 7 * * 1-5',
        tz: 'Asia/Seoul',
        scheduleKind: 'cron',
        everyMs: null,
        atMs: null,
        system: false,
        nextRunAt: 100,
        lastStatus: 'ok',
        sessionKey: 'agent:brief:cron:job-1',
      },
      {
        id: 'job-2',
        name: 'weekly',
        agentId: 'chief',
        enabled: false,
        schedule: 'Every hour',
        cronExpr: null,
        tz: null,
        scheduleKind: 'every',
        everyMs: 3_600_000,
        atMs: null,
        system: false,
        nextRunAt: 200,
        lastStatus: null,
        sessionKey: null,
      },
    ])
  })
})

describe('parseRoutineRunSessionKey', () => {
  it('prefers the newest run entry session key', () => {
    expect(
      parseRoutineRunSessionKey({
        entries: [{ sessionKey: 'agent:brief:cron:job-1' }, { sessionKey: 'agent:brief:other' }],
      }),
    ).toBe('agent:brief:cron:job-1')
    expect(parseRoutineRunSessionKey({ sessionKey: 'agent:brief:sticky' })).toBe(
      'agent:brief:sticky',
    )
    expect(parseRoutineRunSessionKey({ entries: [{}] })).toBeNull()
  })
})

describe('formatGatewayError', () => {
  it('names a missing operator.admin scope from structured details', () => {
    expect(
      formatGatewayError(
        {
          code: 'FORBIDDEN',
          gatewayCode: 'FORBIDDEN',
          message: 'missing scope: operator.admin',
          details: {
            code: 'MISSING_SCOPE',
            missingScope: 'operator.admin',
            requiredScopes: ['operator.admin'],
          },
        },
        'cron.update',
      ),
    ).toBe('Gateway denied cron.update: missing scope operator.admin (requires operator.admin)')
  })

  it('falls back to the legacy missing-scope message shape', () => {
    expect(
      formatGatewayError(
        { code: 'FORBIDDEN', message: 'missing scope: operator.admin' },
        'cron.run',
      ),
    ).toBe('Gateway denied cron.run: missing scope operator.admin (requires operator.admin)')
  })

  it('names an unknown cron method', () => {
    expect(
      formatGatewayError(
        { code: 'INVALID_REQUEST', message: 'unknown method: cron.enable' },
        'cron.enable',
      ),
    ).toBe('Gateway does not support cron.enable: unknown method: cron.enable')
  })
})

describe('parseAgentFrame', () => {
  const frame = (stream: string, data: unknown) =>
    parseAgentFrame({ runId: 'r1', sessionKey: 'agent:chief:desk', stream, data })?.signal

  it('reads a tool item as a step keyed by its tool call id', () => {
    expect(
      parseAgentFrame({
        runId: 'r1',
        sessionKey: 'agent:chief:desk',
        agentId: 'chief',
        stream: 'item',
        data: {
          itemId: 'tool:t1',
          toolCallId: 't1',
          name: 'exec',
          kind: 'tool',
          phase: 'start',
          title: 'Exec date',
          status: 'running',
        },
      }),
    ).toEqual({
      runId: 'r1',
      sessionKey: 'agent:chief:desk',
      agentId: 'chief',
      parentKey: null,
      signal: {
        kind: 'step',
        step: { id: 't1', tool: 'exec', title: 'Exec date', status: 'running' },
      },
    })
  })

  it('carries the parent session key of a spawned child run', () => {
    expect(
      parseAgentFrame({
        runId: 'r2',
        sessionKey: 'agent:test:subagent:1',
        spawnedBy: 'agent:test:main',
        stream: 'lifecycle',
        data: { phase: 'start' },
      }),
    ).toMatchObject({ sessionKey: 'agent:test:subagent:1', parentKey: 'agent:test:main' })
  })

  it('ends a step done or failed and ignores items that are not tools', () => {
    const item = { itemId: 'tool:t1', kind: 'tool', name: 'exec', phase: 'end' }
    expect(frame('item', { ...item, status: 'completed' })).toMatchObject({
      step: { status: 'done' },
    })
    expect(frame('item', { ...item, status: 'failed' })).toMatchObject({
      step: { id: 'tool:t1', status: 'error' },
    })
    expect(frame('item', { ...item, kind: 'thinking' })).toBeNull()
  })

  it('reads tool input on start and output on result from session.tool frames', () => {
    expect(
      frame('tool', {
        phase: 'start',
        name: 'mcp__openclaw__exec',
        toolCallId: 't1',
        args: { command: 'echo pong' },
      }),
    ).toEqual({ kind: 'step', step: { id: 't1', tool: 'exec', input: 'echo pong' } })
    expect(
      frame('tool', {
        phase: 'result',
        name: 'mcp__openclaw__exec',
        toolCallId: 't1',
        isError: true,
        result: [{ type: 'text', text: 'boom' }],
      }),
    ).toEqual({ kind: 'step', step: { id: 't1', tool: 'exec', output: 'boom', status: 'error' } })
  })

  it('ends the run on lifecycle finishing or end with the visible reply', () => {
    const reply = { disposition: 'visible', text: 'pong' }
    expect(
      frame('lifecycle', { phase: 'finishing', aborted: false, terminalReply: reply }),
    ).toEqual({ kind: 'end', end: { outcome: 'done', error: null, reply: 'pong' } })
    expect(frame('lifecycle', { phase: 'end', aborted: true })).toEqual({
      kind: 'end',
      end: { outcome: 'aborted', error: null, reply: null },
    })
    expect(
      frame('lifecycle', { phase: 'end', stopReason: 'error', error: 'rate limited' }),
    ).toEqual({ kind: 'end', end: { outcome: 'error', error: 'rate limited', reply: null } })
  })

  it('follows the model along the fallback chain', () => {
    expect(
      frame('lifecycle', {
        phase: 'fallback',
        selectedProvider: 'anthropic',
        selectedModel: 'claude-test',
        activeProvider: 'openai',
        activeModel: 'gpt-test',
        reasonSummary: 'overloaded',
        attemptSummaries: [],
        attempts: [],
      }),
    ).toEqual({ kind: 'model', model: 'openai/gpt-test' })
    const step = { phase: 'fallback_step', fallbackStepType: 'fallback_step' }
    expect(
      frame('lifecycle', {
        ...step,
        fallbackStepFromModel: 'anthropic/claude-test',
        fallbackStepToModel: 'openai/gpt-test',
        fallbackStepFinalOutcome: 'next_fallback',
      }),
    ).toEqual({ kind: 'model', model: 'openai/gpt-test' })
    expect(
      frame('lifecycle', {
        ...step,
        fallbackStepFromModel: 'openai/gpt-test',
        fallbackStepFinalOutcome: 'chain_exhausted',
      }),
    ).toEqual({ kind: 'model', model: 'openai/gpt-test' })
    expect(
      frame('lifecycle', {
        ...step,
        fallbackStepFromModel: 'openai/gpt-test',
        fallbackStepFinalOutcome: 'succeeded',
      }),
    ).toBeNull()
  })

  it('reports the model and carries no signal for other lifecycle phases', () => {
    expect(frame('lifecycle', { phase: 'model', provider: 'anthropic', model: 'm-1' })).toEqual({
      kind: 'model',
      model: 'm-1',
    })
    expect(frame('lifecycle', { phase: 'model', model: null })).toBeNull()
    expect(frame('lifecycle', { phase: 'start' })).toBeNull()
    expect(frame('thinking', { progressTokens: 5 })).toBeNull()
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

  it('accepts a group post and rejects a malformed one', () => {
    const group = {
      id: 'launch',
      name: 'Launch',
      coordinatorId: 'chief',
      memberIds: ['chief', 'writer'],
      members: [{ id: 'writer', name: 'Writer', displayName: 'Copy Desk' }],
      userText: '@writer hi',
    }
    const base = { sessionKey: 'agent:chief:group-launch', text: 'hi', files: [] }
    expect(parseSendInput({ ...base, group })).toEqual({ ...base, group })
    expect(parseSendInput({ ...base, group: { ...group, members: [{ id: 'x' }] } })).toBeNull()
    expect(parseSendInput({ ...base, group: { ...group, userText: 3 } })).toBeNull()
  })
})

describe('reply and reaction protocol', () => {
  it('reads the reply a user message was sent with', () => {
    const [message] = parseHistory({
      messages: [
        {
          role: 'user',
          content: 'Move it',
          timestamp: 5,
          __openclaw: {
            id: 'u2',
            replyToId: 'a1',
            replyToPreview: { text: 'Here is the plan', senderLabel: 'Chief' },
          },
        },
      ],
    })
    expect(message?.replyTo).toEqual({ id: 'a1', text: 'Here is the plan', sender: 'Chief' })
  })

  it('keeps a reply id without a preview and leaves plain messages without one', () => {
    const [linked, plain] = parseHistory({
      messages: [
        { role: 'user', content: 'a', timestamp: 1, __openclaw: { id: 'u1', replyToId: 'x' } },
        { role: 'user', content: 'b', timestamp: 2, __openclaw: { id: 'u2' } },
      ],
    })
    expect(linked?.replyTo).toEqual({ id: 'x', text: '', sender: null })
    expect(plain && 'replyTo' in plain).toBe(false)
  })

  it('passes reply and replace ids through send input', () => {
    expect(
      parseSendInput({
        sessionKey: 'agent:chief:desk',
        text: 'hi',
        files: [],
        replyToId: 'a1',
        replaceId: 'u2',
      }),
    ).toEqual({
      sessionKey: 'agent:chief:desk',
      text: 'hi',
      files: [],
      replyToId: 'a1',
      replaceId: 'u2',
    })
    expect(
      parseSendInput({ sessionKey: 'agent:chief:desk', text: 'hi', files: [], replyToId: 5 }),
    ).toEqual({ sessionKey: 'agent:chief:desk', text: 'hi', files: [] })
  })

  it('validates reaction input', () => {
    const input = { sessionKey: 's', messageId: 'm', emoji: '👍', remove: false }
    expect(parseReactInput(input)).toEqual(input)
    expect(parseReactInput({ ...input, emoji: 'x'.repeat(33) })).toBeNull()
    expect(parseReactInput({ ...input, remove: 'no' })).toBeNull()
    expect(parseReactInput({ ...input, messageId: '' })).toBeNull()
  })

  it('reads reaction summaries from set and list results', () => {
    const summary = { emoji: '👍', count: 2, identities: [{ id: 'p1' }, { id: 'p2' }] }
    expect(
      parseReactionSet({ messageId: 'm', reactions: [summary, { emoji: '', count: 1 }] }),
    ).toEqual([{ emoji: '👍', count: 2 }])
    expect(
      parseReactionList({ sessionId: 'x', reactions: { m1: [summary], m2: [], m3: 'bad' } }),
    ).toEqual({ m1: [{ emoji: '👍', count: 2 }] })
    expect(parseReactionList(null)).toEqual({})
  })

  it('turns rewind editor attachments into files to send again', () => {
    const files = parseRewindAttachments({
      editorText: 'hi',
      editorAttachments: [{ mimeType: 'image/png', data: 'aGk=' }, { mimeType: 'text/plain' }],
    })
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ name: 'attachment-1.png', mimeType: 'image/png' })
    expect(Array.from(files[0]?.data ?? [])).toEqual([104, 105])
    expect(parseRewindAttachments({})).toEqual([])
  })
})

describe('toConnection', () => {
  it('turns a pause into a problem with its detail code', () => {
    expect(
      toConnection({ kind: 'paused', detailCode: 'AUTH_TOKEN_MISMATCH', reason: 'x' }, 'dev-1'),
    ).toEqual({
      kind: 'unavailable',
      problem: { code: 'gateway-auth-failed', detail: 'AUTH_TOKEN_MISMATCH: x' },
    })
  })
})

describe('assistant media', () => {
  const SESSION = 'agent:test-box:main'
  const OUTBOUND = '/home/test/.openclaw/workspace/test-box/media/outbound/avatars'
  const viaGateway = (source: string) =>
    `/__openclaw__/assistant-media?${new URLSearchParams({ source, sessionKey: SESSION }).toString()}`

  it('turns MEDIA: lines on a CLI final row into attachments and hides them', () => {
    const final = {
      role: 'assistant',
      api: 'cli',
      provider: 'claude-cli',
      content: [
        {
          type: 'text',
          text: [
            'Here are the icons.',
            '',
            `MEDIA:${OUTBOUND}/avatar-01.png`,
            `MEDIA:${OUTBOUND}/avatar-02.png`,
            '   MEDIA:"notes/report, final.pdf"',
          ].join('\n'),
        },
      ],
      timestamp: 2,
      __openclaw: { id: 'final-1', seq: 2694 },
    }
    const [message] = parseHistory({ sessionKey: SESSION, messages: [final] })

    expect(message?.text).toBe('Here are the icons.')
    expect(message?.attachments).toEqual([
      {
        name: 'avatar-01.png',
        mimeType: 'image/png',
        size: 0,
        ref: viaGateway(`${OUTBOUND}/avatar-01.png`),
      },
      {
        name: 'avatar-02.png',
        mimeType: 'image/png',
        size: 0,
        ref: viaGateway(`${OUTBOUND}/avatar-02.png`),
      },
      {
        name: 'report, final.pdf',
        mimeType: 'application/pdf',
        size: 0,
        ref: viaGateway('notes/report, final.pdf'),
      },
    ])
  })

  it('shows a reply that is only MEDIA: lines as attachments with no text', () => {
    const [message] = parseHistory({
      sessionKey: SESSION,
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'text', text: `MEDIA:${OUTBOUND}/avatar-01.png\n` }],
          timestamp: 1,
        },
      ],
    })
    expect(message?.text).toBe('')
    expect(message?.attachments.map((attachment) => attachment.name)).toEqual(['avatar-01.png'])
  })

  it('leaves MEDIA: text that is quoted, inline, or inside code alone', () => {
    const text = [
      'Use it like this: MEDIA:/tmp/a.png',
      '`MEDIA:/tmp/b.png`',
      '```',
      'MEDIA:/tmp/c.png',
      '```',
      '    MEDIA:/tmp/d.png',
    ].join('\n')
    const [message] = parseHistory({
      sessionKey: SESSION,
      messages: [{ role: 'assistant', content: [{ type: 'text', text }], timestamp: 1 }],
    })
    expect(message?.text).toBe(text)
    expect(message?.attachments).toEqual([])
  })

  it('keeps MEDIA: lines in user text as text', () => {
    const [message] = parseHistory({
      sessionKey: SESSION,
      messages: [{ role: 'user', content: 'MEDIA:/tmp/a.png', timestamp: 1 }],
    })
    expect(message?.text).toBe('MEDIA:/tmp/a.png')
    expect(message?.attachments).toEqual([])
  })

  it('names delivery-mirror images after their alt text', () => {
    const mirror = {
      role: 'assistant',
      api: 'openclaw-transcript',
      provider: 'openclaw',
      model: 'delivery-mirror',
      content: [
        { type: 'text', text: 'Here are the icons.' },
        {
          type: 'image',
          artifactId: 'artifact_managed_image_0001',
          url: '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full',
          openUrl: '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full',
          alt: 'avatar-01.png',
          mimeType: 'image/png',
          width: 1024,
          height: 1024,
          sizeBytes: 8605,
        },
      ],
      timestamp: 3,
      idempotencyKey: 'run-1:message-tool:Zm9v:mcp-0001',
      __openclaw: { id: 'mirror-1', seq: 2702 },
    }
    const [message] = parseHistory({ sessionKey: SESSION, messages: [mirror] })
    expect(message?.text).toBe('Here are the icons.')
    expect(message?.attachments).toEqual([
      {
        name: 'avatar-01.png',
        mimeType: 'image/png',
        size: 8605,
        ref: '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full',
        alt: 'avatar-01.png',
      },
    ])
  })
})
