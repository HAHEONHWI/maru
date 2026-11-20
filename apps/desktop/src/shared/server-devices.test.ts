import { describe, expect, it } from 'vitest'
import {
  parseDeviceAdd,
  parseDeviceRename,
  probeFailure,
  serverLocations,
  type ServerDevice,
} from './server-devices'

const device = (patch: Partial<ServerDevice>): ServerDevice => ({
  id: 'd',
  kind: 'ssh',
  name: 'Device',
  sshAlias: null,
  pairedAt: null,
  lastSeenAt: null,
  self: false,
  ...patch,
})

describe('server devices', () => {
  it('accepts an ssh host and uses it as the name when none is given', () => {
    expect(parseDeviceAdd({ host: ' build-box ', name: '' })).toEqual({
      host: 'build-box',
      name: 'build-box',
    })
    expect(parseDeviceAdd({ host: 'me@build-box', name: 'Build' })).toEqual({
      host: 'me@build-box',
      name: 'Build',
    })
    expect(parseDeviceAdd({ host: '-oProxyCommand=x' })).toBeNull()
    expect(parseDeviceAdd({ host: 'a b' })).toBeNull()
  })

  it('refuses an empty rename', () => {
    expect(parseDeviceRename({ id: 'd', name: '  ' })).toBeNull()
    expect(parseDeviceRename({ id: 'd', name: ' GPU box ' })).toEqual({ id: 'd', name: 'GPU box' })
  })

  it('splits the probe failure class from the message', () => {
    expect(probeFailure('timeout: build-box did not answer')).toEqual({
      problem: 'timeout',
      error: 'build-box did not answer',
    })
    expect(probeFailure('primary unreachable')).toEqual({
      problem: null,
      error: 'primary unreachable',
    })
  })

  it('makes locations of the primary and ssh devices only', () => {
    const locations = serverLocations([
      device({ id: 'p', kind: 'primary', name: 'home-server' }),
      device({ id: 's', kind: 'ssh', name: 'Build box', sshAlias: 'build-box' }),
      device({ id: 'c', kind: 'client', name: 'Laptop' }),
      device({ id: 'j', kind: 'joined', name: 'Mini' }),
    ])
    expect(locations).toEqual([
      { id: 'device:p', device: 'p', kind: 'primary', label: 'home-server' },
      { id: 'device:s', device: 's', kind: 'ssh', label: 'Build box' },
    ])
  })
})
