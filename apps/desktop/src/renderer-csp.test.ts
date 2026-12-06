import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const html = readFileSync(new URL('./renderer/index.html', import.meta.url), 'utf8')

function directive(policy: string, name: string): string[] {
  const raw = new RegExp(`${name}[^;]+`).exec(policy)?.[0] ?? ''
  return raw.split(/\s+/).slice(1)
}

describe('renderer CSP for attachment previews', () => {
  it('allows blob and https image previews without opening connect-src to the network', () => {
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
    const imgSrc = directive(policy, 'img-src')
    const connectSrc = directive(policy, 'connect-src')

    expect(imgSrc).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:', 'https:']))
    expect(imgSrc).not.toContain('http:')

    expect(connectSrc).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:']))
    expect(connectSrc).not.toContain('https:')
    expect(connectSrc).not.toContain('http:')
  })
  it('plays audio and video only from blob URLs the renderer made from media store bytes', () => {
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
    expect(directive(policy, 'media-src')).toEqual(['blob:'])
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"])
    expect(directive(policy, 'default-src')).toEqual(["'self'"])
  })
})
