import { beforeEach, describe, expect, it } from 'vitest'
import {
  forgetArtifactName,
  resetArtifactTabNames,
  setArtifactOpenedName,
  setArtifactPageTitle,
} from './artifactTabNames'
import { fileArtifactRef } from '../../shared/artifact-ref'
import { paneTabTitle } from './paneLabel'
import { createPane } from './splitTree'

const ID = 'b'.repeat(64)
const URL = `maru-artifact://${ID}/`
const pane = createPane('browser', URL, 'browser-1')

beforeEach(() => {
  resetArtifactTabNames()
})

describe('an artifact tab', () => {
  it('reads the page title', () => {
    setArtifactPageTitle('browser-1', 'Budget')
    expect(paneTabTitle(pane)).toBe('Budget')
  })

  it('reads the file name it was opened from when the page has no title', () => {
    setArtifactOpenedName('browser-1', 'report')
    expect(paneTabTitle(pane)).toBe('report')
  })

  it('is "Page" when the page has no title and no file name, and never the address', () => {
    expect(paneTabTitle(pane)).toBe('Page')
    setArtifactPageTitle('browser-1', URL)
    setArtifactOpenedName('browser-1', URL)
    expect(paneTabTitle(pane)).toBe('Page')
    setArtifactPageTitle('browser-1', `${ID}/`)
    setArtifactOpenedName('browser-1', `${ID}/`)
    expect(paneTabTitle(pane)).toBe('Page')
  })

  it('prefers the page title over the file name', () => {
    setArtifactOpenedName('browser-1', 'report')
    setArtifactPageTitle('browser-1', 'Budget')
    expect(paneTabTitle(pane)).toBe('Budget')
  })

  it('forgets a name once its pane is gone', () => {
    setArtifactOpenedName('browser-1', 'report')
    forgetArtifactName('browser-1')
    expect(paneTabTitle(pane)).toBe('Page')
  })
})

describe('an artifact file tab', () => {
  const file = createPane('artifact', fileArtifactRef(URL), 'file-1')

  it('uses the page title and never the address', () => {
    setArtifactOpenedName('file-1', 'report')
    expect(paneTabTitle(file)).toBe('report')
    setArtifactPageTitle('file-1', 'Budget')
    expect(paneTabTitle(file)).toBe('Budget')
    setArtifactPageTitle('file-1', URL)
    expect(paneTabTitle(file)).toBe('report')
  })
})

describe('a browser tab', () => {
  it('still reads the host', () => {
    expect(paneTabTitle(createPane('browser', 'https://example.com/docs', 'browser-2'))).toBe(
      'example.com',
    )
    expect(paneTabTitle(createPane('browser', null, 'browser-3'))).toBe('New tab')
  })
})
