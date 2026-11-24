import type { Run } from '../../shared/assistant'
import type { WorkerView } from '../../shared/jobs'
import { workerTranscriptKey } from '../../shared/worker-transcript'
import type { TimelineItem } from './timeline'

/** Replaces an empty thinking row with the live assistant text, when a Worker has some. */
export function withWorkerDraft(
  items: readonly TimelineItem[],
  worker: WorkerView,
): TimelineItem[] {
  const draft = worker.liveDraft
  if (!draft) return [...items]
  const kept = items.filter((item) => item.kind !== 'streaming-run' || item.run.draft !== '')
  const at = Date.parse(worker.startedAt)
  const run: Run = {
    runId: `${worker.id}:draft`,
    sessionKey: worker.transcriptConversation
      ? workerTranscriptKey(worker.transcriptConversation)
      : worker.id,
    agentId: worker.agentId ?? '',
    state: 'running',
    startedAt: Number.isNaN(at) ? 0 : at,
    endedAt: null,
    progress: null,
    draft,
    error: null,
    steps: [],
  }
  return [...kept, { kind: 'streaming-run', key: `${worker.id}:draft`, run }]
}
