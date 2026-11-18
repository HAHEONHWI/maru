import type { WorkerTurn, WorkerView } from '@chaeyn/maru-jobs'
import type { Message, RunStep } from '../../shared/assistant'
import type { TimelineItem, Work } from './timeline'
import { isLiveWorker } from './workerView'

type ToolTurn = Extract<WorkerTurn, { kind: 'tool' }>

/**
 * A Worker's recorded conversation as the items Thread renders for a chat:
 * bubbles for prompts and replies, one "Worked" step list per unbroken run of
 * tool calls, and the bot's "Thinking…" line while the Worker is live and has
 * not replied last. Turns carry no times, so the step lists are untimed and
 * every item takes the Worker's start time.
 */
export function workerTimeline(worker: WorkerView): TimelineItem[] {
  const live = isLiveWorker(worker)
  const at = Date.parse(worker.startedAt)
  const turns: readonly WorkerTurn[] =
    worker.transcript?.[0]?.kind === 'user'
      ? worker.transcript
      : [{ kind: 'user', text: worker.instruction ?? worker.title }, ...(worker.transcript ?? [])]
  const items: TimelineItem[] = []
  let tools: ToolTurn[] = []
  const flushTools = (trailing: boolean) => {
    if (tools.length === 0) return
    const running = live && trailing
    const steps = tools.map((turn, index): RunStep => ({
      id: `${worker.id}:step:${items.length}:${index}`,
      tool: turn.tool.toLowerCase(),
      title: turn.title,
      status: turn.status ?? (live ? 'running' : 'done'),
      startedAt: at,
      endedAt: running ? null : at,
      input: null,
      output: null,
    }))
    const work: Work = {
      state: running ? 'running' : 'done',
      startedAt: at,
      endedAt: running ? null : at,
      untimed: true,
      steps,
      subagents: [],
    }
    items.push({ kind: 'work', key: `${worker.id}:work:${items.length}`, work })
    tools = []
  }
  turns.forEach((turn, index) => {
    if (turn.kind === 'tool') {
      tools.push(turn)
      return
    }
    flushTools(false)
    const message: Message = {
      id: `${worker.id}:turn:${index}`,
      role: turn.kind,
      text: turn.text,
      timestamp: at,
      attachments: [],
      error: false,
      tool: null,
    }
    items.push({ kind: 'bubble', key: message.id, message, delivery: { state: 'delivered' } })
  })
  flushTools(true)
  if (live && turns.at(-1)?.kind !== 'assistant') {
    items.push({
      kind: 'streaming-run',
      key: `${worker.id}:thinking`,
      run: {
        runId: `${worker.id}:thinking`,
        sessionKey: worker.id,
        agentId: worker.agentId ?? '',
        state: 'running',
        startedAt: at,
        endedAt: null,
        progress: null,
        draft: '',
        error: null,
        steps: [],
      },
    })
  }
  return items
}
