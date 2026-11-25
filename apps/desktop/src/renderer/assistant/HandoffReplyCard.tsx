import './HandoffReplyCard.css'
import type { Message } from '../../shared/assistant'
import { useAssistant } from './context'

export function HandoffReplyCard({ message }: { message: Message }) {
  const reply = message.handoffReply
  const { store } = useAssistant()
  if (!reply) return null
  return (
    <article
      className="handoff-reply"
      data-message-id={message.id}
      aria-label={`Reply from ${reply.name}`}
    >
      <p className="handoff-reply-label">Reply from {reply.name}</p>
      <p className="handoff-reply-body">{message.text}</p>
      <button
        type="button"
        className="text-button"
        onClick={() => store.dispatch({ type: 'select-agent', agentId: reply.bot })}
      >
        Open chat
      </button>
    </article>
  )
}
