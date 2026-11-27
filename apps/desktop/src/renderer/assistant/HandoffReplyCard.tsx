import './HandoffReplyCard.css'
import type { Message } from '../../shared/assistant'
import { useAssistant } from './context'
import { useT } from '../i18n'

export function HandoffReplyCard({ message }: { message: Message }) {
  const t = useT()
  const reply = message.handoffReply
  const { store } = useAssistant()
  if (!reply) return null
  return (
    <article
      className="handoff-reply"
      data-message-id={message.id}
      aria-label={t('chat.handoff.replyFrom', { name: reply.name })}
    >
      <p className="handoff-reply-label">{t('chat.handoff.replyFrom', { name: reply.name })}</p>
      <p className="handoff-reply-body">{message.text}</p>
      <button
        type="button"
        className="text-button"
        onClick={() => store.dispatch({ type: 'select-agent', agentId: reply.bot })}
      >
        {t('chat.handoff.openChat')}
      </button>
    </article>
  )
}
