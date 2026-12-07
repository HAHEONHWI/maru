import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { allowsMicrophone, askMicrophone } from './microphone'

const page = {
  file: 'file:///Applications/Maru.app/Contents/Resources/app.asar/out/renderer/index.html',
  devServer: null,
}
const app = `${page.file}?pane=chat-1`

describe('microphone access', () => {
  it('asks macOS for the microphone and answers granted elsewhere without asking', async () => {
    const askForMediaAccess = vi.fn(async () => false)
    expect(await askMicrophone('darwin', { askForMediaAccess })).toBe(false)
    expect(askForMediaAccess).toHaveBeenCalledExactlyOnceWith('microphone')
    askForMediaAccess.mockClear()
    expect(await askMicrophone('linux', { askForMediaAccess })).toBe(true)
    expect(await askMicrophone('win32', { askForMediaAccess })).toBe(true)
    expect(askForMediaAccess).not.toHaveBeenCalled()
  })

  it('lets only the app page record audio, never video or another permission', () => {
    expect(allowsMicrophone('media', { mediaTypes: ['audio'], requestingUrl: app }, page)).toBe(
      true,
    )
    expect(allowsMicrophone('media', { mediaTypes: ['video'], requestingUrl: app }, page)).toBe(
      false,
    )
    expect(
      allowsMicrophone('media', { mediaTypes: ['audio', 'video'], requestingUrl: app }, page),
    ).toBe(false)
    expect(allowsMicrophone('media', { mediaTypes: [], requestingUrl: app }, page)).toBe(false)
    expect(allowsMicrophone('notifications', { requestingUrl: app }, page)).toBe(false)
    for (const requestingUrl of [
      'file:///tmp/other.html',
      'https://example.com/',
      'not a url',
      '',
    ]) {
      expect(allowsMicrophone('media', { mediaTypes: ['audio'], requestingUrl }, page)).toBe(false)
    }
  })

  it('trusts the dev server origin only when the app runs from it', () => {
    const dev = { ...page, devServer: 'http://localhost:5173' }
    const details = { mediaTypes: ['audio'], requestingUrl: 'http://localhost:5173/?fake=1' }
    expect(allowsMicrophone('media', details, dev)).toBe(true)
    expect(allowsMicrophone('media', details, page)).toBe(false)
    expect(
      allowsMicrophone(
        'media',
        { mediaTypes: ['audio'], requestingUrl: 'http://localhost:5174/' },
        dev,
      ),
    ).toBe(false)
  })

  it('declares the microphone use and entitlement that macOS requires', () => {
    const builder = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
    const entitlements = readFileSync(
      new URL('../../build/entitlements.mac.plist', import.meta.url),
      'utf8',
    )
    expect(builder).toMatch(/\n {4}NSMicrophoneUsageDescription: \S.+\n/)
    expect(entitlements).toMatch(/<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/)
  })
})
