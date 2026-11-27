import { Fragment, useContext, useSyncExternalStore, type CSSProperties } from 'react'
import { mentionColor } from '../../shared/agent-appearance'
import type { GroupMemberName } from '../../shared/groupRouting'
import { agentAppearanceStore } from './agentAppearance'
import { tokenizeGroupMentions, type MentionSegment } from './groupMentions'
import { ThreadContext } from './thread-context'

export type MentionVariant = 'chip' | 'ink'

const EMPTY_TEAMS: readonly GroupMemberName[] = []

export function MentionText({
  text,
  members,
  teams = EMPTY_TEAMS,
  plain = false,
}: {
  text: string
  members: readonly GroupMemberName[]
  teams?: readonly GroupMemberName[]
  /** Composer ink: coloured text only, never a chip and never clickable. */
  plain?: boolean
}) {
  const appearances = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  const { openMention } = useContext(ThreadContext)
  const mode: MentionVariant = plain ? 'ink' : 'chip'
  const className = mode === 'ink' ? 'mention-ink' : 'mention-chip'
  const segments = tokenizeGroupMentions(text, members, teams)
  const styleFor = (segment: Extract<MentionSegment, { kind: 'mention' }>) =>
    segment.target === 'team'
      ? undefined
      : ({
          '--mention-color': mentionColor(
            segment.agentId,
            segment.displayName,
            appearances[segment.agentId],
          ),
        } as CSSProperties)
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind !== 'mention') return <Fragment key={index}>{segment.text}</Fragment>
        const key = `${segment.agentId}-${String(index)}`
        const ids =
          segment.target === 'team'
            ? { 'data-team-id': segment.agentId }
            : { 'data-agent-id': segment.agentId }
        if (mode === 'chip' && openMention) {
          return (
            <button
              key={key}
              type="button"
              className={className}
              {...ids}
              style={styleFor(segment)}
              onClick={() => openMention({ kind: segment.target, id: segment.agentId })}
            >
              {segment.text}
            </button>
          )
        }
        return (
          <span key={key} className={className} {...ids} style={styleFor(segment)}>
            {segment.text}
          </span>
        )
      })}
    </>
  )
}
