import { Fragment } from 'react'
import type { GroupMemberName } from '../../shared/groupRouting'
import { tokenizeGroupMentions } from './groupMentions'

/**
 * Renders message text with group member `@mentions` highlighted as inline chips.
 * Unknown `@words`, emails, and quoted lines stay plain text.
 */
export function MentionText({
  text,
  members,
}: {
  text: string
  members: readonly GroupMemberName[]
}) {
  const segments = tokenizeGroupMentions(text, members)
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'mention' ? (
          <span
            key={`${segment.agentId}-${String(index)}`}
            className="mention-chip"
            data-agent-id={segment.agentId}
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
