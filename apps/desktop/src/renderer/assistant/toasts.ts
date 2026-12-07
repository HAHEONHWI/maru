import type { IconName } from './icons'

export type ToastAction = {
  label: string
  run(): void
}

export type Toast = {
  id: string
  message: string
  action?: ToastAction
  secondaryAction?: ToastAction
  placement?: 'titlebar'
  icon?: IconName
  tone?: 'error'
  dismissing?: true
}

type Listener = () => void

const listeners = new Set<Listener>()
let toasts: Toast[] = []
let seq = 0
const timers = new Map<string, number>()

const AUTO_DISMISS_MS = 8_000
const TITLEBAR_DISMISS_MS = 250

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

function removeToast(id: string): void {
  clearTimer(id)
  const next = toasts.filter((toast) => toast.id !== id)
  if (next.length === toasts.length) return
  toasts = next
  emit()
}

export function dismissToast(id: string): void {
  const toast = toasts.find((entry) => entry.id === id)
  if (!toast || toast.dismissing) return
  if (
    toast.placement !== 'titlebar' ||
    typeof window === 'undefined' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    removeToast(id)
    return
  }

  clearTimer(id)
  toasts = toasts.map((entry) => (entry.id === id ? { ...entry, dismissing: true } : entry))
  timers.set(
    id,
    window.setTimeout(() => removeToast(id), TITLEBAR_DISMISS_MS),
  )
  emit()
}

export function showToast(
  message: string,
  action?: ToastAction,
  {
    placement,
    icon,
    tone,
    secondaryAction,
  }: Pick<Toast, 'placement' | 'icon' | 'tone' | 'secondaryAction'> = {},
): string {
  const existing = placement && toasts.find((toast) => toast.placement === placement)
  const id = existing?.id ?? `toast-${String(++seq)}`
  if (
    !existing ||
    existing.dismissing ||
    existing.message !== message ||
    existing.action !== action ||
    existing.secondaryAction !== secondaryAction ||
    existing.icon !== icon ||
    existing.tone !== tone
  ) {
    const next: Toast = {
      id,
      message,
      ...(action ? { action } : {}),
      ...(secondaryAction ? { secondaryAction } : {}),
      ...(placement ? { placement } : {}),
      ...(icon ? { icon } : {}),
      ...(tone ? { tone } : {}),
    }
    toasts = existing ? toasts.map((toast) => (toast.id === id ? next : toast)) : [...toasts, next]
    emit()
  }
  if (typeof window !== 'undefined') {
    clearTimer(id)
    timers.set(
      id,
      window.setTimeout(
        () => {
          dismissToast(id)
        },
        placement === 'titlebar' && !action ? 3_000 : AUTO_DISMISS_MS,
      ),
    )
  }
  return id
}

export function resetToasts(): void {
  for (const id of timers.keys()) clearTimer(id)
  toasts = []
  seq = 0
  emit()
}
