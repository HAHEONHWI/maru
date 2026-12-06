import { describe, expect, it } from 'vitest'
import { diffSoulText } from './soulDiff'

describe('diffSoulText', () => {
  it('highlights changed words inside one edited line', () => {
    const diff = diffSoulText(
      '- Short weekly reports with links at the end',
      '- Short weekly reports with links first',
    )
    expect(diff.added).toBe(1)
    expect(diff.removed).toBe(1)
    expect(diff.rows).toHaveLength(2)
    expect(diff.rows[0]).toEqual({
      kind: 'removed',
      text: '- Short weekly reports with links at the end',
      segments: [
        { text: '- Short weekly reports with links ', changed: false },
        { text: 'at the end', changed: true },
      ],
    })
    expect(diff.rows[1]).toEqual({
      kind: 'added',
      text: '- Short weekly reports with links first',
      segments: [
        { text: '- Short weekly reports with links ', changed: false },
        { text: 'first', changed: true },
      ],
    })
  })

  it('splits single-line prose into sentences so only the edited sentence changes', () => {
    const before =
      'Keeps the Operations runbook current. Sends the weekly report on Friday afternoon. Escalates outages right away.'
    const after =
      'Keeps the Operations runbook current. Sends the weekly report on Friday morning. Escalates outages right away.'
    const diff = diffSoulText(before, after)
    expect(diff.added).toBe(1)
    expect(diff.removed).toBe(1)
    expect(diff.rows.map((row) => row.kind)).toEqual(['equal', 'removed', 'added', 'equal'])
    expect(diff.rows[0]?.text).toBe('Keeps the Operations runbook current.')
    expect(diff.rows[1]?.segments).toEqual([
      { text: 'Sends the weekly report on Friday ', changed: false },
      { text: 'afternoon.', changed: true },
    ])
    expect(diff.rows[2]?.segments).toEqual([
      { text: 'Sends the weekly report on Friday ', changed: false },
      { text: 'morning.', changed: true },
    ])
    expect(diff.rows[3]?.text).toBe('Escalates outages right away.')
  })

  it('shows all lines as added for a new section', () => {
    const diff = diffSoulText('', '- Deploys and incident notes\n- Weekly status report')
    expect(diff.added).toBe(2)
    expect(diff.removed).toBe(0)
    expect(diff.rows).toEqual([
      { kind: 'added', text: '- Deploys and incident notes' },
      { kind: 'added', text: '- Weekly status report' },
    ])
  })

  it('shows all lines as removed for a cleared section', () => {
    const diff = diffSoulText('- School assignments\n- Personal mail', '')
    expect(diff.added).toBe(0)
    expect(diff.removed).toBe(2)
    expect(diff.rows).toEqual([
      { kind: 'removed', text: '- School assignments' },
      { kind: 'removed', text: '- Personal mail' },
    ])
  })

  it('diffs Korean text on whitespace without splitting mid-syllable', () => {
    const before = '주간 보고서는 링크를 맨 아래에 두고 짧게 정리해요.'
    const after = '주간 보고서는 링크를 맨 위에 두고 간결하게 정리해요.'
    const diff = diffSoulText(before, after)
    expect(diff.added).toBe(1)
    expect(diff.removed).toBe(1)
    expect(diff.rows[0]?.segments).toEqual([
      { text: '주간 보고서는 링크를 맨 ', changed: false },
      { text: '아래에', changed: true },
      { text: ' 두고 ', changed: false },
      { text: '짧게', changed: true },
      { text: ' 정리해요.', changed: false },
    ])
    expect(diff.rows[1]?.segments).toEqual([
      { text: '주간 보고서는 링크를 맨 ', changed: false },
      { text: '위에', changed: true },
      { text: ' 두고 ', changed: false },
      { text: '간결하게', changed: true },
      { text: ' 정리해요.', changed: false },
    ])
    expect(diff.rows[0]?.segments?.map((segment) => segment.text).join('')).toBe(before)
    expect(diff.rows[1]?.segments?.map((segment) => segment.text).join('')).toBe(after)
  })

  it('collapses long unchanged runs while keeping surrounding context', () => {
    const before = ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5', 'Line 6', 'Old tail'].join(
      '\n',
    )
    const after = ['Line 1', 'Line 2', 'Line 3', 'Line 4', 'Line 5', 'Line 6', 'New tail'].join(
      '\n',
    )
    const diff = diffSoulText(before, after)
    expect(diff.blocks).toHaveLength(5)
    expect(diff.blocks[0]).toEqual({
      kind: 'collapsed',
      rows: [
        { kind: 'equal', text: 'Line 1' },
        { kind: 'equal', text: 'Line 2' },
        { kind: 'equal', text: 'Line 3' },
        { kind: 'equal', text: 'Line 4' },
      ],
    })
    expect(diff.blocks[1]).toEqual({ kind: 'row', row: { kind: 'equal', text: 'Line 5' } })
    expect(diff.blocks[2]).toEqual({ kind: 'row', row: { kind: 'equal', text: 'Line 6' } })
    expect(diff.blocks[3]?.kind).toBe('row')
    expect(diff.blocks[4]?.kind).toBe('row')
  })

  it('does not split numbered list prefixes or filenames as sentences', () => {
    const before = '1. Keep SOUL.md under 4096 bytes. Check work/reports/ weekly.'
    const after = '1. Keep SOUL.md under 4096 bytes. Check work/reports/ daily.'
    const diff = diffSoulText(before, after)
    expect(diff.rows.map((row) => row.text)).toEqual([
      '1. Keep SOUL.md under 4096 bytes.',
      'Check work/reports/ weekly.',
      'Check work/reports/ daily.',
    ])
  })

  it('handles empty before and after cleanly', () => {
    const diff = diffSoulText('', '')
    expect(diff).toEqual({ rows: [], blocks: [], added: 0, removed: 0 })
  })
})
