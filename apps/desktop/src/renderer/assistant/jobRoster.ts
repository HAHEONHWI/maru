import { pickRosterWorker, type WorkerView } from '@chaeyn/maru-jobs'
import { liveJobCards } from './jobEvents'

export function rosterJobSubtitle(workers: readonly WorkerView[]): string | null {
  const live = liveJobCards(workers)
  const top = pickRosterWorker(live)
  if (!top) return null
  const count = live.length
  const head = count > 1 ? `${count} Workers · ${top.title}` : top.title
  return top.progress ? `${head} · ${top.progress}` : head
}
