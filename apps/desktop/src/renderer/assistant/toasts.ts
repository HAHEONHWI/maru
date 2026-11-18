/** Calm in-app toasts for optimistic mutation failures (spec 0023). */

export type ToastAction = {
  label: string
  run(): void
}

export type Toast = {
  id: string
  message: string
  action?: ToastAction
}

type Listener = () => void

const listeners = new Set<Listener>()
let toasts: Toast[] = []
let seq = 0
const timers = new Map<string, number>()

const AUTO_DISMISS_MS = 8_000

function emit(): void {
  for (const listener of listeners) listener()
}

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer !== undefined) {
    window.clearTimeout(timer)
    timers.delete(id)
  }
}

export function listToasts(): readonly Toast[] {
  return toasts
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function dismissToast(id: string): void {
  clearTimer(id)
  const next = toasts.filter((toast) => toast.id !== id)
  if (next.length === toasts.length) return
  toasts = next
  emit()
}

export function showToast(message: string, action?: ToastAction): string {
  const id = `toast-${String(++seq)}`
  toasts = [...toasts, { id, message, ...(action ? { action } : {}) }]
  emit()
  if (typeof window !== 'undefined') {
    clearTimer(id)
    timers.set(
      id,
      window.setTimeout(() => {
        dismissToast(id)
      }, AUTO_DISMISS_MS),
    )
  }
  return id
}

/** Test helper. */
export function resetToasts(): void {
  for (const id of timers.keys()) clearTimer(id)
  toasts = []
  seq = 0
  emit()
}
