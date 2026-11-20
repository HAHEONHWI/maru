import { Fragment, useSyncExternalStore, type CSSProperties } from 'react'
import { mentionColor } from '../../shared/agent-appearance'
import type { GroupMemberName } from '../../shared/groupRouting'
import { agentAppearanceStore } from './agentAppearance'
import { tokenizeGroupMentions } from './groupMentions'

export type MentionVariant = 'chip' | 'ink' | 'sent'

const VARIANT_CLASS: Record<MentionVariant, string> = {
  chip: 'mention-chip',
  ink: 'mention-ink',
  sent: 'mention-sent',
}

export function MentionText({
  text,
  members,
  plain = false,
  variant,
}: {
  text: string
  members: readonly GroupMemberName[]
  plain?: boolean
  variant?: MentionVariant
}) {
  const appearances = useSyncExternalStore(
    agentAppearanceStore.subscribe,
    agentAppearanceStore.getMap,
    agentAppearanceStore.getMap,
  )
  const mode: MentionVariant = variant ?? (plain ? 'ink' : 'chip')
  const className = VARIANT_CLASS[mode]
  const segments = tokenizeGroupMentions(text, members)
  return (
    <>
      {segments.map((segment, index) =>
        segment.kind === 'mention' ? (
          <span
            key={`${segment.agentId}-${String(index)}`}
            className={className}
            data-agent-id={segment.agentId}
            style={
              mode === 'sent'
                ? undefined
                : ({
                    '--mention-color': mentionColor(
                      segment.agentId,
                      segment.displayName,
                      appearances[segment.agentId],
                    ),
                  } as CSSProperties)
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
