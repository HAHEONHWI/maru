import type { IpcMain } from 'electron'
import {
  ASSISTANT_CHANNELS,
  type RoutineDraftInput,
  type RoutineEditInput,
} from '../../shared/assistant'
import type { ServerRoutines } from '../server/routines'
import { parseRoutineScheduleInput } from './schedule'
import type { AssistantService } from './service'

type RoutinesService = Pick<
  AssistantService,
  'setRoutineEnabled' | 'updateRoutineSchedule' | 'runRoutine' | 'openRoutineSession'
>

export type ServerRoutinesRoute = {
  owns(routineId: string): boolean
  ownsBot(agentId: string): boolean
  routines: Pick<
    ServerRoutines,
    'setEnabled' | 'updateSchedule' | 'run' | 'open' | 'create' | 'edit' | 'remove'
  >
}

const SERVER_ONLY = {
  ok: false as const,
  error: 'Routines are created and deleted on Maru Server bots.',
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed !== '' && trimmed.length <= max ? trimmed : null
}

export function parseRoutineDraft(raw: unknown): RoutineDraftInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const agentId = text(value.agentId, 200)
  const name = text(value.name, 200)
  const prompt = text(value.prompt, 100_000)
  const schedule = parseRoutineScheduleInput(value.schedule)
  if (!agentId || !name || !prompt || !schedule) return null
  return { agentId, name, prompt, schedule }
}

export function parseRoutineEdit(raw: unknown): RoutineEditInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const id = text(value.id, 200)
  const name = text(value.name, 200)
  const prompt = text(value.prompt, 100_000)
  const schedule = parseRoutineScheduleInput(value.schedule)
  if (!id || !name || !prompt || !schedule) return null
  return { id, name, prompt, schedule }
}

export function registerRoutinesIpc(
  ipc: Pick<IpcMain, 'handle'>,
  service: RoutinesService,
  server?: ServerRoutinesRoute,
) {
  const serverFor = (id: string) => (server?.owns(id) ? server.routines : null)

  ipc.handle(ASSISTANT_CHANNELS.setRoutineEnabled, (_event, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || typeof enabled !== 'boolean') {
      return { ok: false, error: 'Invalid routine toggle' }
    }
    return serverFor(id)?.setEnabled(id, enabled) ?? service.setRoutineEnabled(id, enabled)
  })
  ipc.handle(ASSISTANT_CHANNELS.updateRoutineSchedule, (_event, id: unknown, raw: unknown) => {
    const schedule = typeof id === 'string' ? parseRoutineScheduleInput(raw) : null
    if (typeof id !== 'string' || !schedule) return { ok: false, error: 'Invalid routine schedule' }
    return (
      serverFor(id)?.updateSchedule(id, schedule) ?? service.updateRoutineSchedule(id, schedule)
    )
  })
  ipc.handle(ASSISTANT_CHANNELS.runRoutine, (_event, id: unknown) => {
    if (typeof id !== 'string') return { ok: false, error: 'Invalid routine id' }
    return serverFor(id)?.run(id) ?? service.runRoutine(id)
  })
  ipc.handle(ASSISTANT_CHANNELS.openRoutineSession, (_event, id: unknown) => {
    if (typeof id !== 'string') return { ok: false, error: 'Invalid routine id' }
    return serverFor(id)?.open(id) ?? service.openRoutineSession(id)
  })
  ipc.handle(ASSISTANT_CHANNELS.createRoutine, (_event, raw: unknown) => {
    const input = parseRoutineDraft(raw)
    if (!input) return { ok: false, error: 'Invalid routine' }
    return server?.ownsBot(input.agentId) ? server.routines.create(input) : SERVER_ONLY
  })
  ipc.handle(ASSISTANT_CHANNELS.editRoutine, (_event, raw: unknown) => {
    const input = parseRoutineEdit(raw)
    if (!input) return { ok: false, error: 'Invalid routine' }
    return serverFor(input.id)?.edit(input) ?? SERVER_ONLY
  })
  ipc.handle(ASSISTANT_CHANNELS.deleteRoutine, (_event, id: unknown) => {
    if (typeof id !== 'string' || id === '') return { ok: false, error: 'Invalid routine id' }
    return serverFor(id)?.remove(id) ?? SERVER_ONLY
  })
}
