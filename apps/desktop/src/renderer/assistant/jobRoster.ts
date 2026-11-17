import { pickRosterJob, type JobView } from '@chaeyn/maru-jobs'
import { liveJobCards } from './jobEvents'

export function rosterJobSubtitle(jobs: readonly JobView[]): string | null {
  const top = pickRosterJob(liveJobCards(jobs))
  if (!top) return null
  return top.progress ? `${top.title} · ${top.progress}` : top.title
}
