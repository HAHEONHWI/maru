import { describe, expect, it } from 'vitest'
import { delimiterOf, parseTable } from './csv'

describe('parseTable', () => {
  it('reads quoted fields, escaped quotes, and line breaks inside quotes', () => {
    const table = parseTable('name,note\r\n"Kim, Test","said ""hi""\nthen left"\nLee,ok\n', ',')
    expect(table.rows).toEqual([
      ['name', 'note'],
      ['Kim, Test', 'said "hi"\nthen left'],
      ['Lee', 'ok'],
    ])
    expect(table.total).toBe(3)
  })

  it('keeps counting past the row limit', () => {
    const text = Array.from({ length: 12 }, (_, i) => `row${String(i)}`).join('\n')
    const table = parseTable(text, ',', 5)
    expect(table.rows).toHaveLength(5)
    expect(table.total).toBe(12)
  })

  it('drops a byte order mark and blank lines', () => {
    expect(parseTable('﻿a\tb\n\n1\t2', '\t').rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })
})

describe('delimiterOf', () => {
  it('uses tabs for tsv files and for tab-heavy text', () => {
    expect(delimiterOf('data.tsv', '', 'a,b')).toBe('\t')
    expect(delimiterOf('data.csv', 'text/csv', 'a\tb\tc\nx')).toBe('\t')
    expect(delimiterOf('data.csv', 'text/csv', 'a,b\tc')).toBe(',')
  })
})
