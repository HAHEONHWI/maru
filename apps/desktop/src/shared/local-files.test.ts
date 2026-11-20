import { describe, expect, it } from 'vitest'
import {
  isRemoteMedia,
  parseGatewayMediaPath,
  parseLocalFilePath,
  parseServerMediaRef,
  serverMediaRef,
} from './local-files'

describe('parseLocalFilePath', () => {
  it('accepts absolute unix paths', () => {
    expect(parseLocalFilePath('/tmp/shot.png')).toBe('/tmp/shot.png')
  })

  it('accepts file URLs', () => {
    expect(parseLocalFilePath('file:///tmp/shot.png')).toBe('/tmp/shot.png')
  })

  it('rejects relative paths, empty values, and media refs', () => {
    expect(parseLocalFilePath('shot.png')).toBeNull()
    expect(parseLocalFilePath('')).toBeNull()
    expect(parseLocalFilePath('media://inbound/shot---1.png')).toBeNull()
    expect(parseLocalFilePath('https://example.com/a.png')).toBeNull()
    expect(parseLocalFilePath('/tmp/has\0null.png')).toBeNull()
  })
})

describe('parseGatewayMediaPath', () => {
  const route = (params: Record<string, string>) =>
    `/__openclaw__/assistant-media?${new URLSearchParams(params).toString()}`

  it('maps an inbound ref to the assistant-media route', () => {
    expect(parseGatewayMediaPath('media://inbound/shot---1.png')).toBe(
      route({ source: 'media://inbound/shot---1.png' }),
    )
    expect(parseGatewayMediaPath('media://inbound/a%20b.png')).toBe(
      route({ source: 'media://inbound/a%20b.png' }),
    )
  })

  it('keeps assistant-media paths with only their source and session', () => {
    const path = route({ source: '/home/test/out/a.png', sessionKey: 'agent:test-box:main' })
    expect(parseGatewayMediaPath(path)).toBe(path)
    expect(parseGatewayMediaPath(`${path}&mediaTicket=t&x=1`)).toBe(path)
    expect(parseGatewayMediaPath('/__openclaw__/assistant-media?sessionKey=k')).toBeNull()
  })

  it('keeps outgoing managed-image paths', () => {
    const path = '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full'
    expect(parseGatewayMediaPath(path)).toBe(path)
  })

  it('rejects other buckets, traversal, queries, and local paths', () => {
    expect(parseGatewayMediaPath('media://outbound/shot.png')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/../openclaw.json')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/a/b.png')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/a%2Fb.png')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/..')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/')).toBeNull()
    expect(parseGatewayMediaPath('media://inbound/a.png?x=1')).toBeNull()
    expect(parseGatewayMediaPath('/api/chat/media/outgoing/')).toBeNull()
    expect(parseGatewayMediaPath('/api/chat/media/outgoing/a/../../../etc/passwd')).toBeNull()
    expect(parseGatewayMediaPath('/api/chat/media/outgoing/a/%2e%2e/b')).toBeNull()
    expect(parseGatewayMediaPath('/api/chat/media/outgoing/a/full?x=1')).toBeNull()
    expect(parseGatewayMediaPath('/tmp/shot.png')).toBeNull()
    expect(parseGatewayMediaPath(42)).toBeNull()
  })
})

describe('parseServerMediaRef', () => {
  const id = 'f'.repeat(64)

  it('reads a media id and keeps it apart from Gateway refs', () => {
    expect(serverMediaRef(id)).toBe(`media://${id}`)
    expect(parseServerMediaRef(`media://${id}`)).toBe(id)
    expect(parseServerMediaRef('media://inbound/a.png')).toBeNull()
    expect(parseServerMediaRef(`media://${id.toUpperCase()}`)).toBeNull()
    expect(parseServerMediaRef(`media://${id}/x`)).toBeNull()
    expect(parseGatewayMediaPath(`media://${id}`)).toBeNull()
    expect(isRemoteMedia(`media://${id}`)).toBe(true)
    expect(isRemoteMedia('media://inbound/a.png')).toBe(true)
    expect(isRemoteMedia('/tmp/a.png')).toBe(false)
  })
})
