import { useEffect, useRef, useState } from 'react'
import type { ChoiceCard as ChoiceCardData, ChoiceOption, Message } from '../../shared/assistant'
import { useAssistant } from './context'
import { Icon } from './icons'
import './choice-card.css'

type Shown = { state: 'open' } | { state: 'picked'; key: string } | { state: 'text' }

function shownOf(card: ChoiceCardData, sent: string | null): Shown {
  if (card.answer?.by === 'option') return { state: 'picked', key: card.answer.key }
  if (card.answer?.by === 'text') return { state: 'text' }
  return sent === null ? { state: 'open' } : { state: 'picked', key: sent }
}

/** A key press answers only from an empty, focused composer, so typing a message is never hijacked. */
function choiceKeyFrom(
  event: KeyboardEvent,
  options: readonly ChoiceOption[],
): ChoiceOption | null {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return null
  const target = event.target
  if (!(target instanceof HTMLTextAreaElement) || !target.classList.contains('composer-input')) {
    return null
  }
  if (target.value.length > 0) return null
  const key = event.key.toUpperCase()
  return options.find((option) => option.key === key) ?? null
}

export function ChoiceCard({
  message,
  card,
  keys,
}: {
  message: Message
  card: ChoiceCardData
  keys: boolean
}) {
  const { store } = useAssistant()
  const [sent, setSent] = useState<string | null>(null)
  const once = useRef(false)
  const shown = shownOf(card, sent)
  const open = shown.state === 'open'

  const pick = (option: ChoiceOption) => {
    if (!open || once.current) return
    once.current = true
    setSent(option.key)
    void store.send(option.label, [], undefined, {
      replyTo: { id: message.id, text: card.question, sender: null },
    })
  }

  useEffect(() => {
    if (!open || !keys) return
    const onKey = (event: KeyboardEvent) => {
      const option = choiceKeyFrom(event, card.options)
      if (!option) return
      event.preventDefault()
      pick(option)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <article
      className="choice-card"
      data-message-id={message.id}
      data-state={shown.state === 'open' ? 'open' : shown.state === 'text' ? 'text' : 'picked'}
      aria-label={card.question}
    >
      <header className="choice-card-head">
        <span className="choice-card-title">{card.question}</span>
        {shown.state === 'text' && <span className="choice-card-state">Answered in chat</span>}
      </header>
      <ul className="choice-card-options">
        {card.options.map((option) => {
          const chosen = shown.state === 'picked' && shown.key === option.key
          return (
            <li key={option.key}>
              <button
                type="button"
                className="choice-card-option"
                data-chosen={chosen || undefined}
                disabled={!open}
                aria-pressed={open ? undefined : chosen}
                aria-keyshortcuts={open && keys ? option.key : undefined}
                onClick={() => pick(option)}
              >
                <span className="choice-card-key" aria-hidden="true">
                  {chosen ? <Icon name="check" size={12} /> : option.key}
                </span>
                <span className="choice-card-text">
                  <span className="choice-card-label">{option.label}</span>
                  {option.description && (
                    <span className="choice-card-description">{option.description}</span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </article>
  )
}
