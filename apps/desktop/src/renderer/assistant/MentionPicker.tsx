import { useEffect, useRef } from 'react'
import type { GroupMemberName } from '../../shared/groupRouting'
import { AgentAvatar } from './Avatar'
import { mentionOptionId } from './groupMentions'

/**
 * Group `@mention` autocomplete listbox anchored above the composer.
 * Focus stays in the composer textarea, which tracks the active item via
 * `aria-activedescendant`.
 */
export function MentionPicker({
  id,
  members,
  activeIndex,
  onHover,
  onSelect,
}: {
  id: string
  members: readonly GroupMemberName[]
  activeIndex: number
  onHover(index: number): void
  onSelect(member: GroupMemberName): void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const activeMember = members[activeIndex]

  useEffect(() => {
    if (!activeMember) return
    const option = listRef.current?.querySelector<HTMLElement>(
      `#${CSS.escape(mentionOptionId(id, activeMember.id))}`,
    )
    option?.scrollIntoView?.({ block: 'nearest' })
  }, [activeMember, id])

  if (members.length === 0) return null

  return (
    <div
      ref={listRef}
      id={id}
      className="mention-picker"
      role="listbox"
      aria-label="Mention a group member"
    >
      {members.map((member, index) => {
        const selected = index === activeIndex
        const showId =
          member.id.toLocaleLowerCase() !== member.displayName.trim().toLocaleLowerCase()
        return (
          // Keyboard input stays in the composer textarea, which tracks this option via
          // aria-activedescendant; pointer events only pick or highlight without stealing focus.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
          <div
            key={member.id}
            id={mentionOptionId(id, member.id)}
            role="option"
            aria-selected={selected}
            className="mention-option"
            data-highlighted={selected || undefined}
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={() => onHover(index)}
            onClick={() => onSelect(member)}
          >
            <AgentAvatar id={member.id} name={member.name} size="sm" />
            <span className="mention-option-name">{member.displayName}</span>
            {showId && <span className="mention-option-id">@{member.id}</span>}
          </div>
        )
      })}
    </div>
  )
}
