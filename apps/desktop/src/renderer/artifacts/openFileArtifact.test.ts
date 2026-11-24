import { describe, expect, it } from 'vitest'
import { artifactUrl } from '../../shared/artifacts'
import { fileArtifactRef } from '../../shared/artifact-ref'
import { planFileArtifactOpen, type OpenPane } from './openFileArtifact'

const ONE = artifactUrl('1'.repeat(64))
const THREE = artifactUrl('3'.repeat(64))
const OTHER = artifactUrl('4'.repeat(64))

const chat: OpenPane = { id: 'chat-1', kind: 'chat', ref: null }

function plan(
  panes: readonly OpenPane[],
  url: string,
  siblingUrls: readonly string[] = [],
  extra: { focusedPaneId?: string | null; fromPaneId?: string } = {},
) {
  return planFileArtifactOpen({
    panes,
    focusedPaneId: extra.focusedPaneId ?? panes[0]?.id ?? null,
    url,
    siblingUrls,
    fromPaneId: extra.fromPaneId,
  })
}

describe('planFileArtifactOpen', () => {
  it('focuses a pane that already shows the file, including a path or a hash', () => {
    const shown: OpenPane = {
      id: 'file-1',
      kind: 'artifact',
      ref: fileArtifactRef(`${ONE}#result`),
    }
    expect(plan([chat, shown], ONE)).toEqual({ type: 'focus', paneId: 'file-1' })
    expect(plan([chat, shown], ONE, [], { fromPaneId: 'chat-1' })).toEqual({
      type: 'focus',
      paneId: 'file-1',
    })
  })

  it('focuses a browser pane that still holds the file address', () => {
    const legacy: OpenPane = { id: 'browser-1', kind: 'browser', ref: ONE }
    expect(plan([chat, legacy], ONE)).toEqual({ type: 'focus', paneId: 'browser-1' })
  })

  it('replaces the pane that shows another version of the same file', () => {
    const shown: OpenPane = { id: 'file-1', kind: 'artifact', ref: fileArtifactRef(ONE) }
    expect(plan([chat, shown], THREE, [ONE])).toEqual({
      type: 'replace',
      paneId: 'file-1',
      ref: fileArtifactRef(THREE),
    })
  })

  it('opens a new file as a tab, beside the source, or in a New pane', () => {
    expect(plan([chat], OTHER)).toEqual({
      type: 'create',
      ref: fileArtifactRef(OTHER),
      beside: null,
    })
    expect(plan([chat], OTHER, [], { fromPaneId: 'chat-1' })).toEqual({
      type: 'create',
      ref: fileArtifactRef(OTHER),
      beside: 'chat-1',
    })
    const picker: OpenPane = { id: 'new-1', kind: 'new', ref: null }
    expect(plan([chat, picker], OTHER, [], { focusedPaneId: 'new-1' })).toEqual({
      type: 'fill',
      paneId: 'new-1',
      ref: fileArtifactRef(OTHER),
    })
  })

  it('does not treat a web browser as a file pane', () => {
    const web: OpenPane = { id: 'web-1', kind: 'browser', ref: 'https://example.com/' }
    expect(plan([chat, web], ONE)).toEqual({
      type: 'create',
      ref: fileArtifactRef(ONE),
      beside: null,
    })
  })
})
