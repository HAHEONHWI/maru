import { describe, expect, it } from 'vitest'
import {
  parseConnectInput,
  parseConnectionUpdate,
  parseConnectorUpdate,
  parseCustomConnector,
} from './server-connectors'

describe('server connector inputs', () => {
  it('accepts a sign-in and refuses bad labels and empty client ids', () => {
    expect(
      parseConnectInput({
        connector: 'notes',
        label: 'work',
        clientId: ' my-app ',
        fields: [{ field: 'key', value: 'v' }],
      }),
    ).toEqual({
      connector: 'notes',
      label: 'work',
      clientId: 'my-app',
      fields: [{ field: 'key', value: 'v' }],
    })
    expect(parseConnectInput({ connector: 'gmail', label: '' })).toEqual({
      connector: 'gmail',
      label: '',
    })
    expect(parseConnectInput({ connector: 'notes', label: 'Work' })).toBeNull()
    expect(parseConnectInput({ connector: 'notes', label: 'work', clientId: ' ' })).toBeNull()
    expect(parseConnectInput({ connector: 'notes', label: 'work', connection: '../x' })).toBeNull()
  })

  it('keeps a typed gateway and refuses one that is not a bounded string', () => {
    expect(
      parseConnectInput({
        connector: 'gmail',
        label: '',
        gateway: ' https://gateway.example.com ',
      }),
    ).toEqual({ connector: 'gmail', label: '', gateway: 'https://gateway.example.com' })
    expect(parseConnectInput({ connector: 'gmail', label: '', gateway: '  ' })).toEqual({
      connector: 'gmail',
      label: '',
    })
    expect(parseConnectInput({ connector: 'gmail', label: '', gateway: 42 })).toBeNull()
    expect(
      parseConnectInput({ connector: 'gmail', label: '', gateway: `https://${'a'.repeat(2048)}` }),
    ).toBeNull()
  })

  it('accepts a custom connector over http or stdio', () => {
    expect(
      parseCustomConnector({
        id: 'wiki',
        title: ' Team wiki ',
        auth: 'key',
        target: { transport: 'stdio', command: 'wiki-mcp', args: ['--stdio'] },
        keyFields: [{ id: 'key', label: 'Key', where: 'env', name: 'WIKI_KEY', secret: true }],
      }),
    ).toEqual({
      id: 'wiki',
      title: 'Team wiki',
      auth: 'key',
      target: { transport: 'stdio', command: 'wiki-mcp', args: ['--stdio'] },
      keyFields: [{ id: 'key', label: 'Key', where: 'env', name: 'WIKI_KEY', secret: true }],
    })
    expect(
      parseCustomConnector({
        id: 'wiki',
        title: 'Wiki',
        auth: 'magic',
        target: { transport: 'http', url: 'https://x' },
        keyFields: [],
      }),
    ).toBeNull()
  })

  it('needs a field to change', () => {
    expect(parseConnectorUpdate({ id: 'notes' })).toBeNull()
    expect(parseConnectorUpdate({ id: 'notes', tool: { name: 'search', effect: 'send' } })).toEqual(
      {
        id: 'notes',
        tool: { name: 'search', effect: 'send' },
      },
    )
    expect(parseConnectionUpdate({ id: 'notes-work' })).toBeNull()
    expect(parseConnectionUpdate({ id: 'notes-work', default: false })).toBeNull()
    expect(parseConnectionUpdate({ id: 'notes-work', default: true })).toEqual({
      id: 'notes-work',
      default: true,
    })
  })
})
