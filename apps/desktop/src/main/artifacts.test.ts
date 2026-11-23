import type { Session, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  ARTIFACT_MARKDOWN_PATH,
  ARTIFACT_PARTITION,
  ARTIFACT_SVG_PATH,
  artifactSourceUrl,
  artifactUrl,
} from '../shared/artifacts'
import { BROWSER_CHANNELS } from '../shared/browser'
import { artifactResponse, configureArtifacts } from './artifacts'

const ID = 'b'.repeat(64)
const PAGE = '<!doctype html><title>Page</title>'

function depsFor(bytes: Uint8Array) {
  return {
    resolve: vi.fn(async (id: string) => (id === ID ? '/cache/file' : null)),
    read: vi.fn(async () => bytes),
  }
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('artifactResponse', () => {
  it('serves the stored page as HTML under the artifact policy', async () => {
    const response = await artifactResponse(artifactUrl(ID), depsFor(encode(PAGE)))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(PAGE)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('content-security-policy')).toContain("form-action 'none'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('renders Markdown with headings and GFM tables in a fixed page', async () => {
    const markdown = '# Report\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n'
    const response = await artifactResponse(
      artifactUrl(ID, ARTIFACT_MARKDOWN_PATH),
      depsFor(encode(markdown)),
    )
    const body = await response.text()
    expect(response.status).toBe(200)
    expect(body).toContain('<h1>Report</h1>')
    expect(body).toContain('<table>')
    expect(body).toContain('<td>1</td>')
    expect(body.startsWith('<!doctype html>')).toBe(true)
    expect(body).not.toMatch(/<link\b|<script\b[^>]*src=/i)
  })

  it('shows raw HTML in Markdown as text and runs none of it', async () => {
    const markdown = '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n'
    const response = await artifactResponse(
      artifactUrl(ID, ARTIFACT_MARKDOWN_PATH),
      depsFor(encode(markdown)),
    )
    const body = await response.text()
    expect(body).not.toContain('<script')
    expect(body).not.toContain('<img')
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(body).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('shows an SVG through an img with a data URL and never inlines its markup', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    const response = await artifactResponse(
      artifactUrl(ID, ARTIFACT_SVG_PATH),
      depsFor(encode(svg)),
    )
    const body = await response.text()
    expect(response.status).toBe(200)
    expect(body).toContain('<img src="data:image/svg+xml;base64,')
    expect(body).not.toContain('<script')
    expect(body).not.toContain('<svg')
    expect(body).toContain(Buffer.from(svg).toString('base64'))
  })

  it('serves the file as escaped source with line numbers, and nothing in it runs', async () => {
    const page = '<h1 id="a">A & B</h1>\n<script>alert(1)</script>\n'
    const sourceDeps = {
      resolve: vi.fn(async (id: string) => (id === ID ? '/cache/page.html' : null)),
      read: vi.fn(async () => new TextEncoder().encode(page)),
    }
    const response = await artifactResponse(artifactSourceUrl(ID), sourceDeps)
    const body = await response.text()
    expect(response.status).toBe(200)
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(body).toContain('A &amp; B')
    expect(body).not.toContain('<script>')
    expect(body.match(/class="line"/g)).toHaveLength(3)
    expect(body.match(/class="no">\d+</g)).toHaveLength(3)
    expect(body).toContain('class="no">3<')
    const csp = response.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'none'")
    expect(csp).not.toContain('script')
    expect(csp).toContain("form-action 'none'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('answers 404 for another path, another scheme, and a page that cannot be fetched', async () => {
    const deps = depsFor(encode(PAGE))
    expect((await artifactResponse(`maru-artifact://${ID}/other.js`, deps)).status).toBe(404)
    expect((await artifactResponse(`maru-artifact://${ID}/anything-else`, deps)).status).toBe(404)
    expect((await artifactResponse(`https://${ID}/`, deps)).status).toBe(404)
    expect((await artifactResponse(artifactUrl('c'.repeat(64)), deps)).status).toBe(404)
  })

  it('keeps the artifact policy and nosniff on every answer it serves', async () => {
    const deps = depsFor(encode(PAGE))
    for (const path of ['/', ARTIFACT_MARKDOWN_PATH, ARTIFACT_SVG_PATH]) {
      const response = await artifactResponse(artifactUrl(ID, path), deps)
      expect(response.headers.get('content-security-policy')).toContain("object-src 'none'")
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
  })
})

describe('configureArtifacts', () => {
  function setup() {
    let filter:
      ((details: { url: string }, callback: (r: { cancel: boolean }) => void) => void) | null = null
    const handle = vi.fn()
    const permission = vi.fn()
    const check = vi.fn()
    const session = {
      protocol: { handle, unhandle: vi.fn() },
      webRequest: {
        onBeforeRequest: (listener: typeof filter) => {
          filter = listener
        },
      },
      setPermissionRequestHandler: permission,
      setPermissionCheckHandler: check,
    } as unknown as Session
    const fromPartition = vi.fn(() => session)
    const sendToHost = vi.fn()
    const controller = configureArtifacts({
      session: { fromPartition },
      resolve: async () => null,
      sendToHost,
    })
    const cancelled = (url: string): boolean => {
      let result = false
      filter?.({ url }, (answer) => {
        result = answer.cancel
      })
      return result
    }
    return { controller, session, fromPartition, handle, permission, check, sendToHost, cancelled }
  }

  it('uses its own session, refuses requests off the list, and grants no permission', () => {
    const h = setup()
    expect(h.fromPartition).toHaveBeenCalledWith(ARTIFACT_PARTITION)
    expect(h.handle).toHaveBeenCalledWith('maru-artifact', expect.any(Function))
    expect(h.cancelled(artifactUrl(ID))).toBe(false)
    expect(h.cancelled('https://unpkg.com/react')).toBe(false)
    expect(h.cancelled('https://example.com/collect')).toBe(true)

    const granted = vi.fn()
    const request = h.permission.mock.calls[0]?.[0] as (
      contents: unknown,
      permission: string,
      callback: (allow: boolean) => void,
    ) => void
    request(null, 'media', granted)
    expect(granted).toHaveBeenCalledWith(false)
    const allowed = h.check.mock.calls[0]?.[0] as () => boolean
    expect(allowed()).toBe(false)
  })

  it('hands a link to a web page over to a browser pane and keeps the artifact pane where it is', () => {
    const h = setup()
    const listeners = new Map<string, (event: { preventDefault(): void }, url: string) => void>()
    const host = { isDestroyed: () => false }
    const guest = {
      id: 7,
      session: h.session,
      hostWebContents: host,
      getType: () => 'webview',
      on: (name: string, listener: (event: { preventDefault(): void }, url: string) => void) => {
        listeners.set(name, listener)
      },
    } as unknown as WebContents
    h.controller.onWebContentsCreated({} as never, guest)
    const navigate = listeners.get('will-navigate')
    if (!navigate) throw new Error('no will-navigate listener')

    const stay = { preventDefault: vi.fn() }
    navigate(stay, artifactUrl(ID))
    expect(stay.preventDefault).not.toHaveBeenCalled()

    const leave = { preventDefault: vi.fn() }
    navigate(leave, 'https://example.com/docs')
    expect(leave.preventDefault).toHaveBeenCalled()
    expect(h.sendToHost).toHaveBeenCalledWith(host, BROWSER_CHANNELS.openUrl, {
      url: 'https://example.com/docs',
      guestWebContentsId: 7,
    })

    const other = { session: {}, getType: () => 'webview', on: vi.fn() } as unknown as WebContents
    h.controller.onWebContentsCreated({} as never, other)
    expect((other.on as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0)
  })
})
