import { describe, expect, it, vi } from 'vitest'
import { ARTIFACT_SCHEME } from '../../shared/artifacts'
import {
  askFixKey,
  artifactOriginKey,
  recordArtifactOrigin,
  subscribeAskFix,
  subscribeArtifactOrigins,
} from './artifactOrigins'
import { composerFill } from './composerFill'

const MEDIA = 'f'.repeat(64)
const PAGE = `${ARTIFACT_SCHEME}://${MEDIA}/`

describe('artifact origins', () => {
  it('remembers the conversation a page was opened from', () => {
    recordArtifactOrigin(PAGE, 'chat:agent:research:main')
    expect(artifactOriginKey(PAGE)).toBe('chat:agent:research:main')
  })

  it('keys a page by its URL path and fragment, not by the dialog that opened it', () => {
    recordArtifactOrigin(`${PAGE}#result`, 'chat:a')
    expect(artifactOriginKey(PAGE)).toBe('chat:a')
  })

  it('has no origin for a page nothing opened', () => {
    expect(artifactOriginKey(`${ARTIFACT_SCHEME}://${'e'.repeat(64)}/`)).toBeNull()
  })

  it('ignores a URL that is not a page and a conversation with no key', () => {
    recordArtifactOrigin('https://example.com/', 'chat:a')
    expect(artifactOriginKey('https://example.com/')).toBeNull()

    const unkeyed = `${ARTIFACT_SCHEME}://${'d'.repeat(64)}/`
    recordArtifactOrigin(unkeyed, null)
    expect(artifactOriginKey(unkeyed)).toBeNull()
  })

  it('allows Ask only while the origin conversation has a composer', () => {
    const page = `${ARTIFACT_SCHEME}://${'c'.repeat(64)}/`
    recordArtifactOrigin(page, 'chat:c')
    expect(askFixKey(page)).toBeNull()

    const stop = composerFill.bind('chat:c', { setText: vi.fn() })
    expect(askFixKey(page)).toBe('chat:c')
    stop()
    expect(askFixKey(page)).toBeNull()
  })

  it('notifies on a new origin and on a composer binding', () => {
    const listener = vi.fn()
    const stop = subscribeAskFix(listener)

    recordArtifactOrigin(`${ARTIFACT_SCHEME}://${'b'.repeat(64)}/`, 'chat:b')
    expect(listener).toHaveBeenCalledTimes(1)

    const stopBind = composerFill.bind('chat:b', { setText: vi.fn() })
    expect(listener).toHaveBeenCalledTimes(2)

    stopBind()
    stop()
  })

  it('notifies origin subscribers only', () => {
    const listener = vi.fn()
    const stop = subscribeArtifactOrigins(listener)
    composerFill.bind('chat:z', { setText: vi.fn() })()
    expect(listener).not.toHaveBeenCalled()
    stop()
  })
})
