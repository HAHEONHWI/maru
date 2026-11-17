import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const html = readFileSync(new URL('./renderer/index.html', import.meta.url), 'utf8')

describe('renderer CSP for attachment previews', () => {
  it('allows blob and http(s) image previews so composer object URLs are not blocked', () => {
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
    expect(policy).toMatch(/img-src[^;]*\bblob:/)
    expect(policy).toMatch(/img-src[^;]*\bdata:/)
    expect(policy).toMatch(/img-src[^;]*\bhttps:/)
    expect(policy).toMatch(/connect-src[^;]*\bblob:/)
  })
})
