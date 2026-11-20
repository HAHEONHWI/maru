import {
  useRef,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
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
      className="message-queue-item"
      role="option"
      aria-selected="false"
      aria-label={`Queued message ${index + 1} of ${total}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={clearDragging}
    >
      <button
        type="button"
        className="message-queue-handle"
        aria-label={`Reorder queued message ${index + 1}`}
        draggable
        onDragStart={onDragStart}
      >
        <Icon name="grip" size={14} />
      </button>
      <textarea
        className="message-queue-text"
        rows={1}
        value={item.text}
        aria-label={`Edit queued message ${index + 1}`}
        onChange={(event) => {
          onEdit(event.target.value)
          const element = event.currentTarget
          element.style.height = 'auto'
          element.style.height = `${element.scrollHeight}px`
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) event.preventDefault()
        }}
      />
      <div className="message-queue-actions">
        <IconButton
          label="Move up"
          icon="chevronUp"
          iconSize={14}
          size="sm"
          disabled={index === 0}
          onClick={() => onMove(-1)}
        />
        <IconButton
          label="Move down"
          icon="chevronDown"
          iconSize={14}
          size="sm"
          disabled={index >= total - 1}
          onClick={() => onMove(1)}
        />
        <button type="button" className="message-queue-send-now" onClick={onSendNow}>
          Send now
        </button>
        <IconButton
          label="Remove from queue"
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
  const queue = useSessionQueue(sessionKey, store)
  const dragFromRef = useRef<number | null>(null)
  if (queue.length === 0) return null

  return (
    <div className="message-queue" data-testid="message-queue">
      <div className="message-queue-header">
        <span className="message-queue-title">
          {queue.length === 1 ? '1 queued' : `${queue.length} queued`}
        </span>
        <span className="message-queue-hint">Sends when the run finishes</span>
      </div>
      <div className="message-queue-list" role="listbox" aria-label="Message queue">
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
