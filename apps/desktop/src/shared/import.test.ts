import { describe, expect, it } from 'vitest'
import {
  importNeedsBot,
  importPathLabel,
  importPlaces,
  importProgressLine,
  parseImportRunRequest,
} from './import'

const device = (patch: { id: string; kind: string; name: string; self?: boolean }) => ({
  self: false,
  ...patch,
})

describe('import places', () => {
  it('adds This computer when this app is not a readable device', () => {
    const places = importPlaces([
      device({ id: 'dev-primary', kind: 'primary', name: 'Home server' }),
      device({ id: 'dev-app', kind: 'client', name: 'Maru (desktop)', self: true }),
      device({ id: 'dev-gpu', kind: 'ssh', name: 'GPU box' }),
    ])
    expect(places.map((place) => place.label)).toEqual(['Home server', 'GPU box', 'This computer'])
  })

  it('hides This computer when this app is the primary', () => {
    const places = importPlaces([
      device({ id: 'dev-primary', kind: 'primary', name: 'Home server', self: true }),
      device({ id: 'dev-app', kind: 'client', name: 'Maru (desktop)' }),
    ])
    expect(places.map((place) => place.label)).toEqual(['Home server'])
  })

  it('requires a bot for Claude Code and Codex only', () => {
    expect(importNeedsBot('claude-code')).toBe(true)
    expect(importNeedsBot('codex')).toBe(true)
    expect(importNeedsBot('grok-bot')).toBe(false)
  })

  it('formats the progress line', () => {
    expect(importProgressLine('staging', 2, 10)).toBe('Staging 2 of 10')
    expect(importProgressLine('reading', 1, 1)).toBe('Reading 1 of 1')
    expect(importProgressLine('writing', 4, 40)).toBe('Writing 4 of 40')
  })

  it('shows a file name, not a directory', () => {
    expect(importPathLabel('/tmp/demo/maru-from-grok-bot.zip')).toBe('maru-from-grok-bot.zip')
  })

  it('rejects a request that is not an import', () => {
    expect(parseImportRunRequest(null)).toBeNull()
    expect(
      parseImportRunRequest({
        source: 'codex',
        place: { kind: 'computer' },
        bot: 'bot-test',
        exportPath: null,
        bundlePath: null,
        dataPath: null,
        dryRun: true,
      }),
    ).toMatchObject({ source: 'codex', dryRun: true })
  })
})
