import { describe, expect, it } from 'vitest'
import {
  ARTIFACT_MARKDOWN_PATH,
  ARTIFACT_PAGE_PATH,
  ARTIFACT_SVG_PATH,
  artifactContentSecurityPolicy,
  artifactKindOf,
  artifactPathname,
  artifactMediaId,
  artifactPageName,
  artifactRequestAllowed,
  artifactSourceUrl,
  artifactTabName,
  artifactViewPath,
  artifactUrl,
  isArtifactFile,
  isArtifactUrl,
} from './artifacts'

const ID = 'a'.repeat(64)

describe('artifact URLs', () => {
  it('names one media id and nothing else', () => {
    expect(artifactUrl(ID)).toBe(`maru-artifact://${ID}/`)
    expect(artifactSourceUrl(ID)).toBe(`maru-artifact://${ID}/source`)
    expect(artifactMediaId(artifactSourceUrl(ID))).toBe(ID)
    expect(isArtifactUrl(artifactSourceUrl(ID))).toBe(true)
    expect(artifactMediaId(artifactUrl(ID))).toBe(ID)
    expect(isArtifactUrl(`maru-artifact://${ID}/index.html`)).toBe(true)
    expect(isArtifactUrl('maru-artifact://short/')).toBe(false)
    expect(isArtifactUrl(`https://${ID}/`)).toBe(false)
    expect(isArtifactUrl('not a url')).toBe(false)
  })

  it('reaches each of the three pages', () => {
    expect(ARTIFACT_PAGE_PATH).toBe('/')
    expect(artifactUrl(ID, ARTIFACT_PAGE_PATH)).toBe(`maru-artifact://${ID}/`)
    expect(artifactUrl(ID, ARTIFACT_MARKDOWN_PATH)).toBe(`maru-artifact://${ID}/markdown`)
    expect(artifactUrl(ID, ARTIFACT_SVG_PATH)).toBe(`maru-artifact://${ID}/svg`)
  })

  it('reads the media id back from every page address', () => {
    expect(artifactMediaId(`maru-artifact://${ID}/`)).toBe(ID)
    expect(artifactMediaId(`maru-artifact://${ID}/markdown`)).toBe(ID)
    expect(artifactMediaId(`maru-artifact://${ID}/svg`)).toBe(ID)
    expect(artifactMediaId(`maru-artifact://${ID}/svg#top`)).toBe(ID)
    expect(artifactMediaId(`maru-artifact://${'A'.repeat(64)}/`)).toBeNull()
  })
})

describe('artifactPageName', () => {
  const url = `maru-artifact://${ID}/#result`

  it('is the page title', () => {
    expect(artifactPageName('  Sales report ', url)).toBe('Sales report')
  })

  it('shows an NFD Korean title as NFC', () => {
    const composed = '계획'
    const decomposed = composed.normalize('NFD')
    expect(decomposed).not.toBe(composed)
    expect(artifactPageName(decomposed, url)).toBe(composed)
    expect(artifactTabName('', url, `${decomposed}.html`)).toBe(`${composed}.html`)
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

describe('artifactViewPath', () => {
  it('is the path the address is at', () => {
    expect(artifactViewPath(`maru-artifact://${ID}/`)).toBe('/')
    expect(artifactViewPath(`maru-artifact://${ID}/markdown`)).toBe('/markdown')
    expect(artifactViewPath(`maru-artifact://${ID}/svg`)).toBe('/svg')
  })

  it('is the view a source address came from', () => {
    expect(artifactViewPath(artifactSourceUrl(ID))).toBe('/')
    expect(artifactViewPath(artifactSourceUrl(ID, '/markdown'))).toBe('/markdown')
    expect(artifactSourceUrl(ID, '/svg')).toBe(`maru-artifact://${ID}/source?view=%2Fsvg`)
  })

  it('falls back to the page for a view the app does not answer', () => {
    expect(artifactViewPath(`maru-artifact://${ID}/source?view=%2Fsource`)).toBe('/')
    expect(artifactViewPath(`maru-artifact://${ID}/source?view=%2Fetc`)).toBe('/')
    expect(artifactViewPath('not a url')).toBe('/')
  })
})

describe('artifactPathname', () => {
  it('decodes Korean, spaces, and emoji that URL.pathname leaves encoded', () => {
    for (const name of ['노트-검색어-각도.md', 'my file.md', 'note 📄.md']) {
      const encoded = `maru-artifact://${ID}/${encodeURIComponent(name)}`
      expect(artifactPathname(encoded)).toBe(`/${name}`)
      expect(new URL(encoded).pathname).not.toBe(`/${name}`)
    }
  })

  it('keeps a path that is not valid percent-encoding', () => {
    expect(artifactPathname(`maru-artifact://${ID}/100%`)).toBe('/100%')
  })
})

describe('artifactKindOf', () => {
  it('reads a Markdown document from its type or its extension', () => {
    expect(artifactKindOf({ name: 'notes.md', mimeType: 'text/markdown' })).toBe('markdown')
    expect(artifactKindOf({ name: 'notes', mimeType: 'text/markdown; charset=utf-8' })).toBe(
      'markdown',
    )
    expect(artifactKindOf({ name: 'notes.md', mimeType: 'application/octet-stream' })).toBe(
      'markdown',
    )
    expect(artifactKindOf({ name: 'notes.markdown', mimeType: 'application/octet-stream' })).toBe(
      'markdown',
    )
  })

  it('reads a drawing from its type or its extension', () => {
    expect(artifactKindOf({ name: 'chart.svg', mimeType: 'image/svg+xml' })).toBe('svg')
    expect(artifactKindOf({ name: 'chart', mimeType: 'image/svg+xml; charset=utf-8' })).toBe('svg')
    expect(artifactKindOf({ name: 'chart.svg', mimeType: 'application/octet-stream' })).toBe('svg')
  })

  it('reads a Korean name, a name with spaces, and an emoji name from the extension', () => {
    expect(
      artifactKindOf({ name: '노트-검색어-각도.md', mimeType: 'application/octet-stream' }),
    ).toBe('markdown')
    expect(artifactKindOf({ name: 'my file.html', mimeType: 'application/octet-stream' })).toBe(
      'html',
    )
    expect(artifactKindOf({ name: 'note 📄.svg', mimeType: 'application/octet-stream' })).toBe(
      'svg',
    )
  })

  it('reads an HTML page from its type or its extension', () => {
    expect(artifactKindOf({ name: 'report.html', mimeType: 'text/html' })).toBe('html')
    expect(artifactKindOf({ name: 'page.HTM', mimeType: 'application/octet-stream' })).toBe('html')
  })

  it('is null for a file the app does not draw itself', () => {
    expect(artifactKindOf({ name: 'photo.png', mimeType: 'image/png' })).toBeNull()
    expect(artifactKindOf({ name: 'bundle.zip', mimeType: 'application/zip' })).toBeNull()
    expect(artifactKindOf({ name: 'notes.md', mimeType: 'text/plain' })).toBeNull()
    expect(artifactKindOf({ name: 'photo.html.png', mimeType: 'image/png' })).toBeNull()
  })
})

describe('isArtifactFile', () => {
  it('is a file the app shows in a pane of its own', () => {
    expect(isArtifactFile({ name: 'report.html', mimeType: 'text/html' })).toBe(true)
    expect(isArtifactFile({ name: 'report', mimeType: 'text/html; charset=utf-8' })).toBe(true)
    expect(isArtifactFile({ name: 'page.HTM', mimeType: 'application/octet-stream' })).toBe(true)
    expect(isArtifactFile({ name: 'notes.md', mimeType: 'text/markdown' })).toBe(true)
    expect(isArtifactFile({ name: 'chart.svg', mimeType: 'image/svg+xml' })).toBe(true)
    expect(isArtifactFile({ name: 'photo.html.png', mimeType: 'image/png' })).toBe(false)
    expect(isArtifactFile({ name: 'bundle.zip', mimeType: 'application/zip' })).toBe(false)
  })
})

describe('artifactRequestAllowed', () => {
  it('allows the page itself, inline data, and the listed hosts over https', () => {
    expect(artifactRequestAllowed(artifactUrl(ID))).toBe(true)
    expect(artifactRequestAllowed('data:text/css,body{}')).toBe(true)
    expect(artifactRequestAllowed(`maru-artifact://${ID}/svg`)).toBe(true)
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
