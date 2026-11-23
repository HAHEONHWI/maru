import { describe, expect, it } from 'vitest'
import {
  artifactContentSecurityPolicy,
  artifactMediaId,
  artifactPageName,
  artifactRequestAllowed,
  artifactTabName,
  artifactUrl,
  isArtifactFile,
  isArtifactUrl,
} from './artifacts'

const ID = 'a'.repeat(64)

describe('artifact URLs', () => {
  it('names one media id and nothing else', () => {
    expect(artifactUrl(ID)).toBe(`maru-artifact://${ID}/`)
    expect(artifactMediaId(artifactUrl(ID))).toBe(ID)
    expect(isArtifactUrl(`maru-artifact://${ID}/index.html`)).toBe(true)
    expect(isArtifactUrl('maru-artifact://short/')).toBe(false)
    expect(isArtifactUrl(`https://${ID}/`)).toBe(false)
    expect(isArtifactUrl('not a url')).toBe(false)
  })
})

describe('artifactPageName', () => {
  const url = `maru-artifact://${ID}/#result`

  it('is the page title', () => {
    expect(artifactPageName('  Sales report ', url)).toBe('Sales report')
  })

  it('is "Page" when the page has no title of its own', () => {
    expect(artifactPageName('', url)).toBe('Page')
    expect(artifactPageName(url, url)).toBe('Page')
    expect(artifactPageName(`maru-artifact://${ID}/`, url)).toBe('Page')
    expect(artifactPageName(`${ID}/`, url)).toBe('Page')
  })
})

describe('artifactTabName', () => {
  const url = `maru-artifact://${ID}/`

  it('is the page title', () => {
    expect(artifactTabName('Budget', url)).toBe('Budget')
  })

  it('is the name the page was opened with when it has no title', () => {
    expect(artifactTabName('', url, 'report')).toBe('report')
    expect(artifactTabName(url, url, 'report')).toBe('report')
  })

  it('is "Page" when neither the page nor the file names it', () => {
    expect(artifactTabName('', url)).toBe('Page')
    expect(artifactTabName(url, url, url)).toBe('Page')
    expect(artifactTabName('', url, `${ID}/`)).toBe('Page')
  })
})

describe('isArtifactFile', () => {
  it('is an HTML file', () => {
    expect(isArtifactFile({ name: 'report.html', mimeType: 'text/html' })).toBe(true)
    expect(isArtifactFile({ name: 'report', mimeType: 'text/html; charset=utf-8' })).toBe(true)
    expect(isArtifactFile({ name: 'page.HTM', mimeType: 'application/octet-stream' })).toBe(true)
    expect(isArtifactFile({ name: 'notes.md', mimeType: 'text/markdown' })).toBe(false)
    expect(isArtifactFile({ name: 'photo.html.png', mimeType: 'image/png' })).toBe(false)
  })
})

describe('artifactRequestAllowed', () => {
  it('allows the page itself, inline data, and the listed hosts over https', () => {
    expect(artifactRequestAllowed(artifactUrl(ID))).toBe(true)
    expect(artifactRequestAllowed('data:text/css,body{}')).toBe(true)
    expect(artifactRequestAllowed('blob:maru-artifact://x/1')).toBe(true)
    expect(artifactRequestAllowed('https://cdn.jsdelivr.net/npm/chart.js')).toBe(true)
    expect(artifactRequestAllowed('https://fonts.gstatic.com/s/inter.woff2')).toBe(true)
  })

  it('refuses every other request', () => {
    expect(artifactRequestAllowed('https://example.com/')).toBe(false)
    expect(artifactRequestAllowed('http://cdn.jsdelivr.net/npm/chart.js')).toBe(false)
    expect(artifactRequestAllowed('https://evil.cdn.jsdelivr.net.example.com/x.js')).toBe(false)
    expect(artifactRequestAllowed('http://127.0.0.1:8787/healthz')).toBe(false)
    expect(artifactRequestAllowed('file:///etc/passwd')).toBe(false)
    expect(artifactRequestAllowed('wss://example.com/socket')).toBe(false)
    expect(artifactRequestAllowed('maru-artifact://short/')).toBe(false)
  })

  it('states the same hosts in the policy header', () => {
    const policy = artifactContentSecurityPolicy()
    expect(policy).toContain('https://unpkg.com')
    expect(policy).toContain("form-action 'none'")
    expect(policy).not.toContain('*')
  })
})
