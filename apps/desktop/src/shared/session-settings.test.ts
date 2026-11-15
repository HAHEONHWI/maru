import { describe, expect, it } from 'vitest'
import type { ConnectionState } from './assistant'
import {
  applicableOverrides,
  controlAccess,
  thinkingLabel,
  type ControlsView,
} from './session-settings'

const connected = (
  scopes: string[],
  methods = ['models.list', 'sessions.patch'],
): ConnectionState => ({
  kind: 'connected',
  serverVersion: 'test',
  scopes,
  methods,
})

describe('controlAccess', () => {
  it('allows everything but full access with write scope', () => {
    const access = controlAccess(connected(['operator.read', 'operator.write']))
    expect(access.model).toEqual({ ok: true })
    expect(access.permission).toEqual({ ok: true })
    expect(access.fullAccess).toEqual({
      ok: false,
      reason:
        'Full access needs the operator.admin scope. This device has operator.read, operator.write.',
    })
  })

  it('allows full access with the admin scope', () => {
    expect(controlAccess(connected(['operator.admin'])).fullAccess).toEqual({ ok: true })
  })

  it('names the missing scope, the missing method, or the lost connection', () => {
    expect(controlAccess(connected(['operator.read'])).thinking).toEqual({
      ok: false,
      reason: 'Needs the operator.write scope. This device has operator.read.',
    })
    const noModels = controlAccess(connected(['operator.write'], ['sessions.patch']))
    expect(noModels.model).toEqual({
      ok: false,
      reason: 'This Gateway does not offer models.list.',
    })
    expect(noModels.thinking).toEqual({ ok: true })
    expect(controlAccess({ kind: 'connecting' }).permission).toEqual({
      ok: false,
      reason: 'Connect to the Gateway to change this.',
    })
  })
})

describe('applicableOverrides', () => {
  const view: ControlsView = {
    models: [
      { ref: 'acme/a', name: 'A', unavailable: null, thinkingLevels: [], thinkingDefault: null },
      {
        ref: 'acme/b',
        name: 'B',
        unavailable: 'No credentials',
        thinkingLevels: [],
        thinkingDefault: null,
      },
    ],
    settings: { model: null, thinkingLevel: null, permissionMode: null },
    defaults: {
      model: 'acme/a',
      thinkingLevel: 'low',
      thinkingLevels: [
        { id: 'low', label: 'low' },
        { id: 'high', label: 'high' },
      ],
      permissionMode: null,
    },
  }

  it('drops defaults the Gateway or this device cannot apply', () => {
    const access = controlAccess(connected(['operator.write']))
    expect(
      applicableOverrides(
        { model: 'acme/b', thinkingLevel: 'max', permissionMode: 'full' },
        view,
        access,
      ),
    ).toEqual({ model: null, thinkingLevel: null, permissionMode: null })
    expect(
      applicableOverrides(
        { model: 'acme/a', thinkingLevel: 'high', permissionMode: 'guarded' },
        view,
        access,
      ),
    ).toEqual({ model: 'acme/a', thinkingLevel: 'high', permissionMode: 'guarded' })
  })
})

it('labels thinking levels for people', () => {
  expect(thinkingLabel('xhigh')).toBe('Extra high')
  expect(thinkingLabel('medium')).toBe('Medium')
})
