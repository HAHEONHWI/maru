import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useT } from '../i18n'
import { Icon } from './icons'
import {
  messageQueueStore,
  type MessageQueueStore,
  type QueuedMessage,
  type SessionQueue,
} from './messageQueueModel'
import { IconButton } from './ui'

type Props = {
  sessionKey: string
  store?: MessageQueueStore
  onSendNow(id: string): void
}

function useSessionQueue(sessionKey: string, store: MessageQueueStore): SessionQueue {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get(sessionKey),
    () => store.get(sessionKey),
  )
}

function QueueRow({
  item,
  index,
  total,
  dragFromRef,
  onEdit,
  onRemove,
  onMove,
  onReorder,
  onSendNow,
}: {
  item: QueuedMessage
  index: number
  total: number
  dragFromRef: RefObject<number | null>
  onEdit(text: string): void
  onRemove(): void
  onMove(delta: -1 | 1): void
  onReorder(from: number, to: number): void
  onSendNow(): void
}) {
  const t = useT()
  const rowRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const editing = draft !== null
  const value = draft ?? item.text

  useLayoutEffect(() => {
    const element = textRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [value])

  useLayoutEffect(() => {
    const element = textRef.current
    if (!element) return
    if (editing) {
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    } else if (document.activeElement === element) {
      rowRef.current?.focus()
    }
  }, [editing])

  const startEditing = () => {
    if (!editing) setDraft(item.text)
  }

  const finishEditing = (save: boolean) => {
    if (draft === null) return
    if (save && draft.trim() && draft !== item.text) onEdit(draft)
    setDraft(null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'ArrowUp' && !event.altKey) {
      event.preventDefault()
      onMove(-1)
    } else if (event.key === 'ArrowDown' && !event.altKey) {
      event.preventDefault()
      onMove(1)
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onRemove()
    }
  }

  const onDragStart = (event: DragEvent<HTMLButtonElement>) => {
    dragFromRef.current = index
    event.currentTarget.closest('.message-queue-item')?.setAttribute('data-dragging', 'true')
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', item.id)
  }

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  const clearDragging = (event: DragEvent) => {
    event.currentTarget.closest('.message-queue-item')?.removeAttribute('data-dragging')
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const from = dragFromRef.current
    dragFromRef.current = null
    clearDragging(event)
    if (from === null || from === index) return
    onReorder(from, index)
  }

  return (
    <div
      ref={rowRef}
      className="message-queue-item"
      role="option"
      aria-selected="false"
      aria-label={t('composer.queue.item', { index: index + 1, total })}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={clearDragging}
    >
      <button
        type="button"
        className="message-queue-handle"
        aria-label={t('composer.queue.reorder', { index: index + 1 })}
        draggable
        onDragStart={onDragStart}
      >
        <Icon name="grip" size={14} />
      </button>
      <textarea
        ref={textRef}
        className="message-queue-text"
        rows={1}
        value={value}
        readOnly={!editing}
        tabIndex={editing ? 0 : -1}
        data-editing={editing || undefined}
        aria-label={t('composer.queue.edit', { index: index + 1 })}
        onClick={startEditing}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finishEditing(true)}
        onKeyDown={(event) => {
          if (!editing || event.nativeEvent.isComposing) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            finishEditing(true)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            finishEditing(false)
          }
        }}
      />
      <div className="message-queue-actions">
        <IconButton
          label={t('composer.queue.moveUp')}
          icon="chevronUp"
          iconSize={14}
          size="sm"
          disabled={index === 0}
          onClick={() => onMove(-1)}
        />
        <IconButton
          label={t('composer.queue.moveDown')}
          icon="chevronDown"
          iconSize={14}
          size="sm"
          disabled={index >= total - 1}
          onClick={() => onMove(1)}
        />
        <button type="button" className="message-queue-send-now" onClick={onSendNow}>
          {t('composer.queue.sendNow')}
        </button>
        <IconButton
          label={t('composer.queue.edit', { index: index + 1 })}
          icon="edit"
          iconSize={14}
          size="sm"
          onMouseDown={(event) => event.preventDefault()}
          onClick={startEditing}
        />
        <IconButton
          label={t('composer.queue.remove')}
          icon="close"
          iconSize={12}
          size="sm"
          onClick={onRemove}
        />
      </div>
    </div>
  )
}

export function MessageQueue({
  sessionKey,
  store = messageQueueStore,
  onSendNow,
}: Props): ReactNode {
  const t = useT()
  const queue = useSessionQueue(sessionKey, store)
  const dragFromRef = useRef<number | null>(null)
  if (queue.length === 0) return null

  return (
    <div className="message-queue" data-testid="message-queue">
      <div className="message-queue-header">
        <span className="message-queue-title">
          {t('composer.queue.count', { count: queue.length })}
        </span>
        <span className="message-queue-hint">{t('composer.queue.hint')}</span>
      </div>
      <div className="message-queue-list" role="listbox" aria-label={t('composer.queue.label')}>
        {queue.map((item, index) => (
          <QueueRow
            key={item.id}
            item={item}
            index={index}
            total={queue.length}
            dragFromRef={dragFromRef}
            onEdit={(text) => store.updateText(sessionKey, item.id, text)}
            onRemove={() => store.remove(sessionKey, item.id)}
            onMove={(delta) => store.move(sessionKey, item.id, delta)}
            onReorder={(from, to) => store.reorder(sessionKey, from, to)}
            onSendNow={() => onSendNow(item.id)}
          />
        ))}
      </div>
    </div>
  )
}
