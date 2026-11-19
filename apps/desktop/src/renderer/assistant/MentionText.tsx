import { Fragment, useSyncExternalStore, type CSSProperties } from 'react'
import { mentionColor } from '../../shared/agent-appearance'
import type { GroupMemberName } from '../../shared/groupRouting'
import { agentAppearanceStore } from './agentAppearance'
import { tokenizeGroupMentions } from './groupMentions'

/**
 * Renders message text with group member `@mentions` highlighted as inline chips.
 * Unknown `@words`, emails, and quoted lines stay plain text.
 */
export function MentionText({
  text,
  members,
  plain = false,
}: {
  text: string
  members: readonly GroupMemberName[]
  plain?: boolean
}) {
  const appearances = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  const segments = tokenizeGroupMentions(text, members)
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'mention' ? (
          <span
            key={`${segment.agentId}-${String(index)}`}
            className={plain ? 'mention-ink' : 'mention-chip'}
            data-agent-id={segment.agentId}
            style={
              {
                '--mention-color': mentionColor(
                  segment.agentId,
                  segment.displayName,
                  appearances[segment.agentId],
                ),
              } as CSSProperties
            }
          >
            {segment.text}
          </span>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  )
}
