import type { QueueAction, QueuedMessage } from '../../shared/assistant'

export function applyQueueAction(
  items: readonly QueuedMessage[],
  action: QueueAction,
): QueuedMessage[] {
  switch (action.kind) {
    case 'edit':
      return items.map((item) =>
        item.turnId === action.turnId ? { ...item, text: action.text } : item,
      )
    case 'remove':
    case 'send-now':
      return items.filter((item) => item.turnId !== action.turnId)
    case 'move': {
      const from = items.findIndex((item) => item.turnId === action.turnId)
      const to = Math.min(action.index, items.length - 1)
      const item = items[from]
      if (!item || from === to) return [...items]
      const next = items.filter((_, index) => index !== from)
      next.splice(to, 0, item)
      return next
    }
  }
}
