import { describe, expect, it } from 'vitest'
import type { Message, MessageProvenance } from '../../shared/assistant'
import { withDirectGroupPreamble } from '../../shared/groupRouting'
import { messageFromName, readDirectGroupOrigin, readSystemEvent } from './sysEvents'
import { buildTimeline } from './timeline'

function userMessage(
  id: string,
  text: string,
  extra: { provenance?: MessageProvenance; display?: boolean; senderName?: string } = {},
): Message {
  return {
    id,
    role: 'user',
    text,
    timestamp: 1,
    attachments: [],
    error: false,
    tool: null,
    ...extra,
  }
}

const FIXTURES = {
  asyncExec: userMessage(
    'exec-u1',
    'An async command you ran earlier has completed. The result is shown in the system messages above. Please relay the command output to the user in a helpful way.',
    { provenance: { kind: 'internal_system', sourceTool: 'exec' } },
  ),
  cronWake: userMessage('cron-u1', '[cron:job-1 Morning briefing] Check the calendar.', {
    display: false,
    provenance: {
      kind: 'internal_system',
      sourceTool: 'cron',
      sourcePromptPrefix: '[cron:job-1 Morning briefing]',
      jobId: 'job-1',
      runId: 'run-1',
      sourceSessionKey: 'agent:brief:cron:job-1:run:run-1',
    },
  }),
  heartbeat: userMessage('hb-u1', 'Heartbeat', {
    provenance: { kind: 'internal_system', sourceTool: 'heartbeat' },
  }),
  interSession: userMessage(
    'inter-u1',
    [
      '[Inter-session message] sourceSession=agent:research:main sourceChannel=internal sourceTool=sessions_send isUser=false',
      'Queue depth is fine; no action needed.',
    ].join('\n'),
    {
      provenance: {
        kind: 'inter_session',
        sourceSessionKey: 'agent:research:main',
        sourceChannel: 'internal',
        sourceTool: 'sessions_send',
      },
    },
  ),
  subagentAnnounce: userMessage('sub-u1', 'PRIVATE CHILD RESULT', {
    display: false,
    provenance: {
      kind: 'inter_session',
      sourceTool: 'subagent_announce',
      sourceSessionKey: 'agent:chief:subagent:worker-1',
      sourceRole: 'subagent',
    },
  }),
  realUser: userMessage('human-u1', 'please check the queue'),
  externalUserLookalike: userMessage('human-u2', '[cron:daily Daily check] This is my example.', {
    provenance: { kind: 'external_user', sourceTool: 'cron_execution' },
  }),
}

describe('readSystemEvent', () => {
  it('classifies async exec completions from provenance before English prose', () => {
    expect(readSystemEvent(FIXTURES.asyncExec)).toMatchObject({
      kind: 'background-task',
      label: 'Background task finished',
    })
  })

  it('classifies cron and heartbeat wakes as Routine ran', () => {
    expect(readSystemEvent(FIXTURES.cronWake)).toMatchObject({
      kind: 'routine',
      label: 'Routine ran',
      sourceAgentId: 'brief',
    })
    expect(readSystemEvent(FIXTURES.heartbeat)).toMatchObject({
      kind: 'routine',
      label: 'Routine ran',
    })
  })

  it('classifies inbound sessions_send as Message from <bot>', () => {
    expect(readSystemEvent(FIXTURES.interSession)).toMatchObject({
      kind: 'inter-session',
      label: 'Message from research',
      sourceAgentId: 'research',
      sourceSessionKey: 'agent:research:main',
    })
  })

  it('uses the sender name for a UUID bot and never the id or session key', () => {
    const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const named = userMessage('inter-uuid', 'See the note.', {
      senderName: 'Field Notes',
      provenance: {
        kind: 'inter_session',
        sourceSessionKey: `agent:${uuid}:main`,
        sourceTool: 'bot.message',
      },
    })
    expect(readSystemEvent(named)?.label).toBe('Message from Field Notes')

    const missing = userMessage('inter-missing', 'See the note.', {
      provenance: {
        kind: 'inter_session',
        sourceSessionKey: `agent:${uuid}:main`,
        sourceTool: 'bot.message',
      },
    })
    expect(readSystemEvent(missing)?.label).toBe('Message from another bot')

    const keyed = userMessage('inter-key', 'See the note.', {
      senderName: `agent:${uuid}:main`,
      provenance: {
        kind: 'inter_session',
        sourceSessionKey: `agent:${uuid}:main`,
        sourceTool: 'bot.message',
      },
    })
    expect(readSystemEvent(keyed)?.label).toBe('Message from another bot')
    expect(messageFromName({ senderName: 'Lead and you', sourceAgentId: 'lead' })).toBe(
      'Lead and you',
    )
  })

  it('classifies inbound group sessions_send as from team <slug>', () => {
    const fromGroup = {
      ...FIXTURES.interSession,
      id: 'group-in',
      text: [
        '[Inter-session message] sourceSession=agent:chief:group-desk sourceTool=sessions_send',
        'Please draft the brief.',
      ].join('\n'),
      provenance: {
        kind: 'inter_session',
        sourceSessionKey: 'agent:chief:group-desk',
        sourceTool: 'sessions_send',
      },
    }
    expect(readSystemEvent(fromGroup)).toMatchObject({
      kind: 'group-message',
      label: 'from team desk',
      sourceAgentId: 'chief',
      sourceSessionKey: 'agent:chief:group-desk',
    })
  })

  it('classifies subagent completion provenance as Subagent finished', () => {
    expect(FIXTURES.subagentAnnounce.provenance).toMatchObject({
      kind: 'inter_session',
      sourceTool: 'subagent_announce',
      sourceRole: 'subagent',
    })
    expect(readSystemEvent(FIXTURES.subagentAnnounce)).toMatchObject({
      kind: 'subagent',
      label: 'Subagent finished',
      sourceAgentId: 'chief',
    })
  })

  it('leaves real user messages alone, including cron-looking external_user text', () => {
    expect(readSystemEvent(FIXTURES.realUser)).toBeNull()
    expect(readSystemEvent(FIXTURES.externalUserLookalike)).toBeNull()
  })

  it('leaves text that only looks like a host notice alone without provenance', () => {
    expect(
      readSystemEvent(userMessage('legacy-exec', 'Exec completed (code 0) :: output')),
    ).toBeNull()
  })

  it('classifies a direct group opener as from team <name> in 1:1 chats', () => {
    const text = withDirectGroupPreamble(
      { id: 'design-review', name: 'Design review' },
      [
        { id: 'chief', name: 'Chief', displayName: 'Chief' },
        { id: 'research', name: 'Research', displayName: 'Research' },
      ],
      'post-1',
      '@Research check contrast.',
    )
    const direct = userMessage('direct-u1', text, {
      provenance: { kind: 'external_user' },
    })
    expect(readDirectGroupOrigin(direct)).toEqual({
      groupId: 'design-review',
      fallbackName: 'Design review',
    })
    expect(readSystemEvent(direct)).toMatchObject({
      kind: 'group-message',
      label: 'from team Design review',
      groupId: 'design-review',
    })

    const withFields: Message = {
      ...userMessage('direct-u2', 'check contrast'),
      fromGroup: 'design-review',
      groupName: 'Design Ops',
    }
    expect(readSystemEvent(withFields)).toMatchObject({
      kind: 'group-message',
      label: 'from team Design Ops',
      groupId: 'design-review',
      groupName: 'Design Ops',
    })

    const withFromGroupOnly: Message = {
      ...userMessage('direct-u3', 'check contrast'),
      fromGroup: 'Launch',
    }
    expect(readSystemEvent(withFromGroupOnly)).toMatchObject({
      kind: 'group-message',
      label: 'from team Launch',
      groupId: 'Launch',
    })
  })
})

describe('buildTimeline system events', () => {
  it('renders fixture notices as system-event rows, never user bubbles', () => {
    const messages = [
      FIXTURES.realUser,
      FIXTURES.asyncExec,
      FIXTURES.interSession,
      FIXTURES.subagentAnnounce,
      FIXTURES.externalUserLookalike,
    ]
    const items = buildTimeline({
      entries: messages.map((message) => ({ message, delivery: { state: 'delivered' } })),
      firstUnreadId: null,
      runs: [],
      draft: null,
      subagents: [],
      now: 10_000,
    })
    const kinds = items
      .filter((item) => item.kind === 'bubble' || item.kind === 'system-event')
      .map((item) =>
        item.kind === 'bubble' ? `bubble:${item.message.id}` : `event:${item.event.label}`,
      )
    expect(kinds).toEqual([
      'bubble:human-u1',
      'event:Background task finished',
      'event:Message from research',
      'event:Subagent finished',
      'bubble:human-u2',
    ])
  })
})
