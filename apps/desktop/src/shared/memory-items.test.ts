import { describe, expect, it } from 'vitest'
import {
  activeItems,
  activeText,
  editFactItem,
  isIsoDate,
  listActiveFactItems,
  listSupersededFactItems,
  parseItems,
  restoreSupersededItem,
  retireFactItem,
} from './memory-items'

const SAMPLE = [
  '# People',
  '- Test Person prefers short replies (as of 2026-10-02)',
  '  and no emoji',
  '[2026-09-01] The office is on the fourth floor',
  '',
  '## Schedule',
  '* The team meets on Tuesdays (as of 2026-08-01) (superseded 2026-10-01: The team meets on Fridays)',
  '- ~~Lunch is at noon~~',
  '1. The team meets on Fridays (as of 2026-10-01)',
  '',
].join('\n')

describe('memory-items', () => {
  it('parses items with dates, continuation lines, and superseded marks matching server rules', () => {
    const items = parseItems(SAMPLE)
    expect(items.map((item) => [item.text, item.date, item.superseded])).toEqual([
      ['Test Person prefers short replies (as of 2026-10-02) and no emoji', null, false],
      ['The office is on the fourth floor', '2026-09-01', false],
      [
        'The team meets on Tuesdays (as of 2026-08-01) (superseded 2026-10-01: The team meets on Fridays)',
        null,
        true,
      ],
      ['~~Lunch is at noon~~', null, true],
      ['The team meets on Fridays', '2026-10-01', false],
    ])
    expect(activeItems(SAMPLE)).toHaveLength(3)
    expect(activeText(SAMPLE)).toBe(
      SAMPLE.replace(/\* The team meets on Tuesdays[^\n]*\n- ~~Lunch is at noon~~\n/, ''),
    )
  })

  it('marks items that do not fit in the Facts budget while keeping newest items', () => {
    const source = [
      '- old one (as of 2025-01-01)',
      '- newest dated (as of 2026-11-01)',
      '- middle (as of 2026-03-01)',
      '- undated after middle',
    ].join('\n')
    const listed = listActiveFactItems(source, 80, 20)
    expect(listed.overBudget).toBe(true)
    expect(listed.notLoadedCount).toBe(2)
    expect(listed.items.map((item) => [item.text, item.fits])).toEqual([
      ['old one', false],
      ['newest dated', true],
      ['middle', false],
      ['undated after middle', true],
    ])

    const under = listActiveFactItems(source, 10_000, 600)
    expect(under.overBudget).toBe(false)
    expect(under.notLoadedCount).toBe(0)
    expect(under.items.every((item) => item.fits)).toBe(true)
  })

  it('parses superseded items from memory/superseded.md and inline lines in facts.md', () => {
    const supersededMd = [
      '- Staging host is old-box (as of 2026-01-01) (superseded 2026-06-01: Staging host is test-box)',
      '- Team meets on Mondays (superseded 2026-07-15)',
      '',
    ].join('\n')
    const list = listSupersededFactItems(supersededMd, SAMPLE)
    expect(
      list.map((item) => ({
        text: item.text,
        asOf: item.asOf,
        supersededDate: item.supersededDate,
        replacedBy: item.replacedBy,
        source: item.source,
      })),
    ).toEqual([
      {
        text: 'Team meets on Mondays',
        asOf: null,
        supersededDate: '2026-07-15',
        replacedBy: null,
        source: 'superseded',
      },
      {
        text: 'Staging host is old-box',
        asOf: '2026-01-01',
        supersededDate: '2026-06-01',
        replacedBy: 'Staging host is test-box',
        source: 'superseded',
      },
      {
        text: 'Lunch is at noon',
        asOf: null,
        supersededDate: null,
        replacedBy: null,
        source: 'facts',
      },
      {
        text: 'The team meets on Tuesdays',
        asOf: '2026-08-01',
        supersededDate: '2026-10-01',
        replacedBy: 'The team meets on Fridays',
        source: 'facts',
      },
    ])
  })

  it('edits one item in place and leaves surrounding lines byte for byte', () => {
    const source = [
      '# Facts',
      '',
      '- Staging host is test-box (as of 2026-01-01)',
      '- Weekly draft is due Wednesday (as of 2026-01-10)',
      '',
    ].join('\n')
    const updated = editFactItem(source, 0, 'Staging host is stage-2', '2026-02-01')
    expect(updated).toBe(
      [
        '# Facts',
        '',
        '- Staging host is stage-2 (as of 2026-02-01)',
        '- Weekly draft is due Wednesday (as of 2026-01-10)',
        '',
      ].join('\n'),
    )
    expect(editFactItem(source, 0, '   ', '2026-02-01')).toBeNull()
    expect(editFactItem(source, 0, 'Valid', '2026-02-30')).toBeNull()
    expect(editFactItem(source, 99, 'Valid', null)).toBeNull()
  })

  it('retires an item from facts.md into memory/superseded.md', () => {
    const facts = '# Facts\n- Currency is EUR (as of 2026-06-01)\n- Rent due on the 5th\n'
    const retired = retireFactItem(facts, '', 0, '2026-12-01')
    expect(retired).toEqual({
      facts: '# Facts\n- Rent due on the 5th\n',
      superseded: '- Currency is EUR (as of 2026-06-01) (superseded 2026-12-01)\n',
      line: '- Currency is EUR (as of 2026-06-01) (superseded 2026-12-01)',
    })
  })

  it('restores a superseded item from memory/superseded.md without duplicating active items', () => {
    const facts = '# Facts\n- Rent due on the 5th\n'
    const superseded =
      '- Currency is EUR (as of 2026-06-01) (superseded 2026-12-01: Currency is CHF)\n'
    const restored = restoreSupersededItem(facts, superseded, { index: 0, source: 'superseded' })
    expect(restored).toEqual({
      facts: '# Facts\n- Rent due on the 5th\n- Currency is EUR (as of 2026-06-01)\n',
      superseded: '',
      changedFacts: true,
      changedSuperseded: true,
    })

    const alreadyActive = restoreSupersededItem(
      '# Facts\n- currency is eur (as of 2026-09-01)\n',
      superseded,
      { index: 0, source: 'superseded' },
    )
    expect(alreadyActive).toEqual({
      facts: '# Facts\n- currency is eur (as of 2026-09-01)\n',
      superseded: '',
      changedFacts: false,
      changedSuperseded: true,
    })
  })

  it('restores an inline-superseded item in facts.md in place', () => {
    const restored = restoreSupersededItem(SAMPLE, '', { index: 2, source: 'facts' })
    expect(restored?.changedFacts).toBe(true)
    expect(restored?.changedSuperseded).toBe(false)
    expect(restored?.facts).toContain('* The team meets on Tuesdays (as of 2026-08-01)')
    expect(restored?.facts).not.toContain('(superseded 2026-10-01')
  })

  it('validates ISO dates strictly', () => {
    expect(isIsoDate('2026-12-07')).toBe(true)
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2026-02-29')).toBe(false)
    expect(isIsoDate('2026-13-01')).toBe(false)
    expect(isIsoDate('not-a-date')).toBe(false)
  })
})
