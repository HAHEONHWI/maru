/** Shared optimistic mutation helper with rollback + toast (spec 0023). */

import { showToast } from './toasts'

export type MutationResult = { ok: true } | { ok: false; error: string }

export type OptimisticMutation<TSnapshot> = {
  /** Apply the reversible local patch. Return a snapshot for rollback. */
  apply(): TSnapshot
  /** Undo `apply()` (and clear any pending markers the caller owns). */
  rollback(snapshot: TSnapshot): void
  /** Gateway / IPC call. */
  commit(): Promise<MutationResult>
  /** Calm toast copy, e.g. "Couldn't delete Research". */
  failureLabel: string
  /**
   * Optional Retry — defaults to re-running the same mutation.
   * Callers that close dialogs before commit should pass a stable retry.
   */
  retry?: () => void
}

/**
 * Apply → commit in the background → rollback + toast on failure.
 * Returns whether the commit succeeded.
 */
export async function runOptimisticMutation<TSnapshot>(
  mutation: OptimisticMutation<TSnapshot>,
): Promise<boolean> {
  const snapshot = mutation.apply()
  let result: MutationResult
  try {
    result = await mutation.commit()
  } catch (error) {
    result = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
  if (result.ok) return true
  mutation.rollback(snapshot)
  const retry =
    mutation.retry ??
    (() => {
      void runOptimisticMutation(mutation)
    })
  showToast(`${mutation.failureLabel}: ${result.error}`, {
    label: 'Retry',
    run: retry,
  })
  return false
}
