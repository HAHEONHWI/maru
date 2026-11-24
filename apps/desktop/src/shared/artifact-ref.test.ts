import { describe, expect, it } from 'vitest'
import { artifactUrl } from './artifacts'
import {
  artifactMediaIdOfPane,
  artifactPaneBranch,
  documentArtifactRef,
  documentIdFromRef,
  fileArtifactRef,
  fileUrlFromRef,
  openedFileUrl,
  paneKeepsGuest,
} from './artifact-ref'

const ID = 'a'.repeat(64)
const URL = artifactUrl(ID, '/markdown')

describe('artifact pane refs', () => {
  it('wraps a file URL and reads it back', () => {
    const ref = fileArtifactRef(URL)
    expect(ref).toBe(`file:${URL}`)
    expect(fileUrlFromRef(ref)).toBe(URL)
    expect(fileUrlFromRef(URL)).toBeNull()
    expect(fileUrlFromRef('file:///tmp/x')).toBeNull()
    expect(fileUrlFromRef(null)).toBeNull()
  })

  it('reads a document id', () => {
    expect(documentArtifactRef('document-plan')).toBe('doc:document-plan')
    expect(documentIdFromRef('doc:document-plan')).toBe('document-plan')
    expect(documentIdFromRef('doc:')).toBeNull()
    expect(documentIdFromRef('list')).toBeNull()
  })

  it('tells a file pane, a document pane, and a list apart', () => {
    expect(artifactPaneBranch({ kind: 'artifact', ref: 'list' })).toBe('list')
    expect(
      artifactPaneBranch({ kind: 'artifact', ref: documentArtifactRef('document-plan') }),
    ).toBe('document')
    expect(artifactPaneBranch({ kind: 'artifact', ref: fileArtifactRef(URL) })).toBe('file')
    expect(artifactPaneBranch({ kind: 'artifact', ref: null })).toBe('missing')
    expect(artifactPaneBranch({ kind: 'browser', ref: 'https://example.com/' })).toBe('missing')
  })

  it('finds the file a pane shows, including a browser pane saved before the merge', () => {
    const filed = { kind: 'artifact', ref: fileArtifactRef(URL) }
    const legacy = { kind: 'browser', ref: URL }
    const web = { kind: 'browser', ref: 'https://example.com/' }
    expect(openedFileUrl(filed)).toBe(URL)
    expect(openedFileUrl(legacy)).toBe(URL)
    expect(openedFileUrl(web)).toBeNull()
    expect(artifactMediaIdOfPane(filed)).toBe(ID)
    expect(paneKeepsGuest(filed)).toBe(true)
    expect(paneKeepsGuest(web)).toBe(true)
    expect(paneKeepsGuest({ kind: 'artifact', ref: 'list' })).toBe(false)
    expect(paneKeepsGuest({ kind: 'artifact', ref: documentArtifactRef('document-plan') })).toBe(
      false,
    )
    expect(paneKeepsGuest(null)).toBe(false)
  })
})
