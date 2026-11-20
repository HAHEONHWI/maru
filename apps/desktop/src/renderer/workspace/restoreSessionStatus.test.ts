import { describe, expect, it } from 'vitest'
import {
  LOCAL_LOCATION,
  sessionKey,
  sshLocation,
  type RunId,
  type RunsListing,
} from '../../shared/runs'
import { restoreSessionStatus } from './restoreSessionStatus'

const HOME = sshLocation('home-server')

const listing = (extra: Partial<RunsListing> = {}): RunsListing => ({
  locations: [
    { id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null },
    { id: HOME, kind: 'ssh', label: 'home-server', problem: null },
  ],
  runs: [],
  terminals: [],
  ...extra,
})

describe('restoreSessionStatus', () => {
  it('waits until the first listing arrives', () => {
    const ref = { kind: 'term' as const, location: LOCAL_LOCATION, id: 'shell-1' as RunId }
    expect(restoreSessionStatus(null, sessionKey(ref), ref)).toEqual({ kind: 'waiting' })
  })

  it('waits, not ended, for a session opened after the listing was read', () => {
    const ref = { kind: 'term' as const, location: LOCAL_LOCATION, id: 'shell-2' as RunId }
    expect(restoreSessionStatus(listing(), sessionKey(ref), ref, true)).toEqual({
      kind: 'waiting',
    })
    const run = { kind: 'run' as const, location: LOCAL_LOCATION, id: 'run-2' as RunId }
    expect(restoreSessionStatus(listing(), sessionKey(run), run, true)).toEqual({
      kind: 'waiting',
    })
  })

  it('is ready when the terminal is still listed', () => {
    const ref = { kind: 'term' as const, location: LOCAL_LOCATION, id: 'shell-1' as RunId }
    const key = sessionKey(ref)
    const status = restoreSessionStatus(
      listing({
        terminals: [
          {
            key,
            location: LOCAL_LOCATION,
            name: 'shell-1',
            cwd: '~/dev',
            persistent: true,
          },
        ],
      }),
      key,
      ref,
    )
    expect(status).toEqual({ kind: 'ready' })
  })

  it('is ready when the run is still listed, including finished runs', () => {
    const ref = { kind: 'run' as const, location: LOCAL_LOCATION, id: 'fix-login' as RunId }
    const key = sessionKey(ref)
    const status = restoreSessionStatus(
      listing({
        runs: [
          {
            id: ref.id,
            key,
            location: LOCAL_LOCATION,
            name: 'fix-login',
            state: 'succeeded',
            startedAt: 1,
            endedAt: 2,
            lastActivityAt: 2,
            lastLine: null,
            resultFirstLine: 'ok',
            reported: true,
            live: false,
            engine: 'claude-code',
            ownerSession: null,
            notifyComplete: true,
          },
        ],
      }),
      key,
      ref,
    )
    expect(status).toEqual({ kind: 'ready' })
  })

  it('marks an ended terminal when the location is fine but the shell is gone', () => {
    const ref = { kind: 'term' as const, location: LOCAL_LOCATION, id: 'gone' as RunId }
    expect(restoreSessionStatus(listing(), sessionKey(ref), ref)).toEqual({ kind: 'ended' })
  })

  it('waits, not ended, for a terminal missing from a listing whose terminals were unread', () => {
    const ref = { kind: 'term' as const, location: LOCAL_LOCATION, id: 'live' as RunId }
    const unread = listing({
      locations: [
        {
          id: LOCAL_LOCATION,
          kind: 'local',
          label: 'This Mac',
          problem: null,
          terminalsUnread: true,
        },
      ],
    })
    expect(restoreSessionStatus(unread, sessionKey(ref), ref)).toEqual({ kind: 'waiting' })
  })

  it('marks a missing run unavailable when the location is fine', () => {
    const ref = { kind: 'run' as const, location: LOCAL_LOCATION, id: 'gone' as RunId }
    expect(restoreSessionStatus(listing(), sessionKey(ref), ref)).toEqual({
      kind: 'unavailable',
    })
  })

  it('reconnects when the location has a problem, even if the session is missing', () => {
    const ref = { kind: 'term' as const, location: HOME, id: 'remote-shell' as RunId }
    const status = restoreSessionStatus(
      listing({
        locations: [
          { id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null },
          {
            id: HOME,
            kind: 'ssh',
            label: 'home-server',
            problem: 'Permission denied (publickey).',
          },
        ],
      }),
      sessionKey(ref),
      ref,
    )
    expect(status).toEqual({
      kind: 'reconnecting',
      label: 'home-server',
      problem: 'Permission denied (publickey).',
    })
  })

  it('reconnects for a run pane on an unreachable host without treating it as unavailable', () => {
    const ref = { kind: 'run' as const, location: HOME, id: 'remote-run' as RunId }
    const status = restoreSessionStatus(
      listing({
        locations: [
          { id: LOCAL_LOCATION, kind: 'local', label: 'This Mac', problem: null },
          { id: HOME, kind: 'ssh', label: 'home-server', problem: 'Host is down.' },
        ],
      }),
      sessionKey(ref),
      ref,
    )
    expect(status.kind).toBe('reconnecting')
  })
})
