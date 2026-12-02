/** @vitest-environment jsdom */
import { FeatureMissingError, type HandoffRoute, type RoutePart } from '@chaeyn/maru-protocol'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import type { HandoffApi, HandoffResult } from '../../shared/handoff'
import { HandoffRouteRow } from './HandoffRouteRow'
import { setHandoffApi } from './handoffClient'
import { listToasts, resetToasts } from './toasts'

const study: RoutePart = {
  bot: 'study',
  name: 'Study',
  topic: 'essay outline',
  reason: 'school work belongs to Study',
  state: 'offered',
}

const research: RoutePart = {
  bot: 'research',
  name: 'Research',
  topic: 'sleep papers',
  reason: 'finding papers is Research’s job',
  state: 'offered',
}

function ask(...parts: RoutePart[]): HandoffRoute {
  return { message: 'msg-user', mode: 'ask', parts }
}

function connectedTo(features: readonly string[]) {
  const view: MaruServerView = {
    reach: { kind: 'address', url: 'http://test-box.example.com:8787' },
    status: { kind: 'connected', features },
  }
  const maruServer: Partial<MaruServerApi> = {
    get: async () => view,
    onChange: () => () => undefined,
  }
  Object.defineProperty(window, 'maru', {
    value: { connection: { maruServer } },
    configurable: true,
    writable: true,
  })
}

function answering(
  result: (route: HandoffRoute) => HandoffResult<HandoffRoute>,
  route: HandoffRoute,
) {
  const api = {
    answer: vi.fn(async () => result(route)),
    undo: vi.fn(async () => result(route)),
    setMode: vi.fn(async () => ({ ok: true as const, value: null })),
  } satisfies HandoffApi
  setHandoffApi(api)
  return api
}

function decided(route: HandoffRoute, state: RoutePart['state']): HandoffRoute {
  return { ...route, parts: route.parts.map((part) => ({ ...part, state })) }
}

afterEach(() => {
  cleanup()
  setHandoffApi(null)
  resetToasts()
  Reflect.deleteProperty(window, 'maru')
})

describe('hand-off row', () => {
  it('offers Hand over and Keep here, and Hand over answers the card for the message', async () => {
    const route = ask(study)
    const api = answering((sent) => ({ ok: true, value: decided(sent, 'handed') }), route)
    render(<HandoffRouteRow id="event-1" route={route} />)
    expect(screen.getByText('This fits Study better: school work belongs to Study')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }))
    expect(await screen.findByText('Handed to Study: school work belongs to Study')).toBeTruthy()
    expect(api.answer).toHaveBeenCalledWith('msg-user', 'hand')
    expect(screen.queryByRole('button', { name: 'Hand over' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('keeps the message here', async () => {
    const route = ask(study)
    const api = answering((sent) => ({ ok: true, value: decided(sent, 'kept') }), route)
    render(<HandoffRouteRow id="event-1" route={route} />)
    fireEvent.click(screen.getByRole('button', { name: 'Keep here' }))
    expect(await screen.findByText('Kept here: essay outline')).toBeTruthy()
    expect(api.answer).toHaveBeenCalledWith('msg-user', 'keep')
  })

  it('shows one line per target and one Hand over for all of them', () => {
    answering((sent) => ({ ok: true, value: sent }), ask(study, research))
    render(<HandoffRouteRow id="event-1" route={ask(study, research)} />)
    expect(screen.getByText('This fits Study better: school work belongs to Study')).toBeTruthy()
    expect(
      screen.getByText('This fits Research better: finding papers is Research’s job'),
    ).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Hand over' })).toHaveLength(1)
  })

  it('shows only the text when the server does not list handoff.answer', async () => {
    connectedTo(['hello', 'bot.list'])
    const api = answering((sent) => ({ ok: true, value: sent }), ask(study))
    render(<HandoffRouteRow id="event-1" route={ask(study)} />)
    expect(
      await screen.findByText('This fits Study better: school work belongs to Study'),
    ).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(api.answer).not.toHaveBeenCalled()
  })

  it('undoes an automatic hand-off until the reply arrives', async () => {
    const route: HandoffRoute = {
      message: 'msg-user',
      mode: 'auto',
      parts: [{ ...study, state: 'handed' }],
    }
    const api = answering((sent) => ({ ok: true, value: decided(sent, 'undone') }), route)
    const { rerender } = render(<HandoffRouteRow id="event-1" route={route} />)
    expect(screen.getByText('Handed to Study: school work belongs to Study')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Withdrawn from Study: essay outline')).toBeTruthy()
    expect(api.undo).toHaveBeenCalledWith('msg-user', 'study')

    const replied: HandoffRoute = {
      ...route,
      parts: [{ ...study, state: 'handed', replied: true }],
    }
    rerender(<HandoffRouteRow id="event-1" route={replied} />)
    expect(screen.getByText('Handed to Study: school work belongs to Study')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('shows the update notice when the server turns out to be older', async () => {
    const route = ask(study)
    answering(() => {
      const error = new FeatureMissingError({ side: 'server', feature: 'handoff.answer' })
      return { ok: false, code: 'outdated', error: error.message, missing: error.missing }
    }, route)
    render(<HandoffRouteRow id="event-1" route={route} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }))
    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
    expect(listToasts()).toEqual([])
  })

  it('reports a failed answer in a toast and keeps the buttons', async () => {
    const route = ask(study)
    answering(() => ({ ok: false, code: 'failed', error: 'hand-off already answered' }), route)
    render(<HandoffRouteRow id="event-1" route={route} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }))
    await vi.waitFor(() =>
      expect(listToasts().map((toast) => toast.message)).toEqual([
        'Couldn’t change the hand-off: hand-off already answered',
      ]),
    )
    expect(screen.getByRole('button', { name: 'Hand over' })).toBeTruthy()
  })
})
