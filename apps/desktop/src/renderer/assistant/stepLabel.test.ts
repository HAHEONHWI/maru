import { describe, expect, it } from 'vitest'
import type { StepStatus } from '../../shared/assistant'
import { presentStep } from './stepLabel'

const step = (
  tool: string,
  title: string,
  input: string | null = null,
  status: StepStatus = 'running',
) => presentStep({ tool, title, input, status })

describe('presentStep', () => {
  it('labels a search from its query and ignores raw output', () => {
    expect(step('web_search', 'https://example.com/issues/1', '{"query":"venue notes"}')).toEqual({
      icon: 'search',
      label: 'Searching "venue notes"',
    })
    expect(step('search', '1 PNG image data, 640 x 480', '{"q":"offsite venue"}').label).toBe(
      'Searching "offsite venue"',
    )
  })

  it('keeps a human title when the input is not arguments', () => {
    expect(step('exec', 'Exec ls notes', 'ls notes')).toEqual({
      icon: 'fileCode',
      label: 'Exec ls notes',
    })
    expect(step('web_search', 'Web search benchmarks', null).label).toBe('Web search benchmarks')
    expect(step('bash', 'Bash npm test').label).toBe('Bash npm test')
  })

  it('reads a command, and prefers the description the model gave', () => {
    expect(step('shell', 'artifact-utf8 0', '{"command":"rg -n venue notes"}').label).toBe(
      'Running rg -n venue notes',
    )
    expect(
      step(
        'shell',
        'artifact-utf8 0',
        '{"command":"rg -n venue notes","description":"Checking open tabs"}',
      ).label,
    ).toBe('Checking open tabs')
    expect(step('process', 'Process poll p1', '{"action":"poll","sessionId":"p1"}').label).toBe(
      'Checking a running command',
    )
    expect(step('exec', 'Exit code 1', null).label).toBe('Running a command')
  })

  it('labels completed and failed shell steps from their saved status', () => {
    const input = '{"command":"printf ok"}'
    expect(step('shell', 'Shell', input, 'running').label).toBe('Running printf ok')
    expect(step('shell', 'Shell', input, 'done').label).toBe('printf ok completed')
    expect(step('shell', 'Shell', input, 'error').label).toBe('printf ok failed')
    expect(step('exec', 'Exit code 1', null, 'error').label).toBe('Command failed')
    expect(step('bash', 'Bash npm test', null, 'done').label).toBe('Bash npm test completed')
  })

  it('names files, history, memory, connectors, and workers from arguments', () => {
    expect(step('read', '1 PNG image data, 640 x 480', '{"path":"notes/offsite.md"}')).toEqual({
      icon: 'file',
      label: 'Reading offsite.md',
    })
    expect(step('read', 'skill', '{"path":"skill:brief"}').label).toBe('Reading brief')
    expect(step('write', '/tmp/note.md', '{"path":"notes/plan.md"}').label).toBe('Writing plan.md')
    expect(step('edit', 'edited', '{"file_path":"notes/plan.md"}').label).toBe('Editing plan.md')
    expect(step('history', '/notes/log', '{"query":"VPS"}')).toEqual({
      icon: 'clock',
      label: 'Searching history for "VPS"',
    })
    expect(step('memory_search', 'memory', '{"query":"offsite"}')).toEqual({
      icon: 'chip',
      label: 'Searching memory for "offsite"',
    })
    expect(
      step('connector_call', 'ok', '{"connection":"calendar/work","tool":"list_events"}'),
    ).toEqual({ icon: 'bolt', label: 'Calendar: list events' })
    expect(step('worker', 'Started Worker', '{"title":"Price check"}')).toEqual({
      icon: 'subagents',
      label: 'Started Worker Price check',
    })
  })

  it('treats a JSON summary as arguments when the arguments field is empty', () => {
    expect(step('search', '{"query":"venue notes"}', '{}').label).toBe('Searching "venue notes"')
    expect(step('mcp__calendar__list_events', 'raw', null)).toEqual({
      icon: 'bolt',
      label: 'Calendar: list events',
    })
    expect(step('web_fetch', 'page', '{"url":"https://example.com/notes"}').label).toBe(
      'Reading example.com/notes',
    )
    expect(step('browser', 'tabs', '{"action":"list_tabs"}').label).toBe('Checking open tabs')
  })

  it('clips a long query inside the quotes and never uses a long blob as the title', () => {
    const query = 'a'.repeat(80)
    expect(step('search', 'notes', JSON.stringify({ query })).label).toBe(
      `Searching "${'a'.repeat(47)}…"`,
    )
    expect(step('read', 'x'.repeat(200), null).label).toBe('Reading a file')
    expect(
      step('sessions_history', 'Session History session agent:research:main, limit 15'),
    ).toEqual({
      icon: 'fileCode',
      label: 'Session History session agent:research:main, limit 15',
    })
  })
})
