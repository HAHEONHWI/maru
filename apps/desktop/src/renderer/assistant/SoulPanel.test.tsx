/** @vitest-environment jsdom */
import * as Tooltip from '@radix-ui/react-tooltip'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { MaruServerApi, MaruServerView } from '../../shared/connection'
import type { SoulApi } from '../../shared/soul'
import { SoulChangeRow } from './SoulChangeRow'
import { SoulPanel } from './SoulPanel'
import { createFakeSoulApi, setSoulApi } from './soulClient'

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

afterEach(() => {
  cleanup()
  setSoulApi(null)
  Reflect.deleteProperty(window, 'maru')
})

describe('SOUL tab', () => {
  it('shows each section, the size, and the history, and reverts an applied change', async () => {
    const api = createFakeSoulApi()
    setSoulApi(api)
    render(<SoulPanel bot="bot-1" />)
    expect(await screen.findAllByText('How I work')).not.toHaveLength(0)
    expect(screen.getByText(/School assignments/)).toBeTruthy()
    expect(screen.getByText(/of 4096 bytes/)).toBeTruthy()
    expect(screen.getByText(/Waits for approval/)).toBeTruthy()
    const [revert] = screen.getAllByRole('button', { name: 'Revert' })
    if (!revert) throw new Error('no Revert button')
    fireEvent.click(revert)
    expect(await screen.findByText(/revert, Applied/)).toBeTruthy()
    const after = await api.get('bot-1')
    expect(after.ok && after.value.changes.find((row) => row.id === 'soul-2')?.status).toBe(
      'reverted',
    )
  })

  it('approves a change that waits for approval', async () => {
    const api = createFakeSoulApi()
    setSoulApi(api)
    render(<SoulPanel bot="bot-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(await screen.findByText(/Maru\/Operations\/ in the vault/)).toBeTruthy()
  })

  it('shows the update notice without asking a server that does not list bot.soul.get', async () => {
    connectedTo(['hello', 'app.version', 'bot.list'])
    const asked: string[] = []
    const api = createFakeSoulApi()
    const watched: SoulApi = {
      ...api,
      get: (bot) => {
        asked.push(bot)
        return api.get(bot)
      },
    }
    setSoulApi(watched)
    render(<SoulPanel bot="bot-1" />)
    expect(
      await screen.findByText('This needs a newer Maru Server. Update Maru Server.'),
    ).toBeTruthy()
    expect(asked).toEqual([])
  })
})

describe('SOUL change row', () => {
  it('shows the change with View and Revert, and opens the before and after', async () => {
    setSoulApi(createFakeSoulApi())
    render(
      <Tooltip.Provider>
        <SoulChangeRow
          event={{ bot: 'bot-1', change: 'soul-2', section: 'how-i-work', status: 'applied' }}
        />
      </Tooltip.Provider>,
    )
    expect(screen.getByText('Updated SOUL: How I work')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Revert' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    expect(await screen.findByText('- Short reports')).toBeTruthy()
  })

  it('offers no Revert on a change that waits for approval', () => {
    setSoulApi(createFakeSoulApi())
    render(
      <SoulChangeRow
        event={{ bot: 'bot-1', change: 'soul-3', section: 'outputs', status: 'pending' }}
      />,
    )
    expect(screen.getByText('SOUL change waits for approval: Where my outputs live')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull()
  })
})
