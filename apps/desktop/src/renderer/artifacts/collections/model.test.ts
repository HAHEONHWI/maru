import { describe, expect, it } from 'vitest'
import {
  boardColumns,
  parseSchema,
  propsFromFilters,
  queryRows,
  visibleRange,
  type CollectionRow,
  type PropertyDef,
  type ViewDef,
} from './model'

function property(
  partial: Pick<PropertyDef, 'id' | 'type' | 'name'> & Partial<PropertyDef>,
): PropertyDef {
  return { options: [], origin: null, ...partial }
}

const status = property({
  id: 'status',
  type: 'select',
  name: 'Status',
  options: [
    { id: 'open', name: 'Open', color: 'gray' },
    { id: 'done', name: 'Done', color: 'green' },
  ],
})

const rating = property({ id: 'rating', type: 'number', name: 'Rating' })

function row(id: string, props: Record<string, unknown>, position = 'a0'): CollectionRow {
  return {
    id,
    title: id,
    position,
    props,
    updated: '2026-01-01T00:00:00.000Z',
  }
}

const table: ViewDef = {
  id: 'view-main',
  name: 'Table',
  type: 'table',
  filters: [],
  sorts: [],
  properties: null,
  group: null,
}

describe('collection rows', () => {
  it('reads every property type from a schema', () => {
    const properties = parseSchema({
      label: { type: 'text', name: 'Label' },
      rating: { type: 'number', name: 'Rating' },
      status: { type: 'select', name: 'Status', options: [{ id: 'open', name: 'Open' }] },
      tags: { type: 'multi_select', name: 'Tags' },
      when: { type: 'date', name: 'When' },
      done: { type: 'checkbox', name: 'Done' },
      site: { type: 'url', name: 'Site' },
      mail: { type: 'email', name: 'Mail' },
      phone: { type: 'phone', name: 'Phone' },
      author: { type: 'relation', name: 'Author' },
      files: { type: 'files', name: 'Files' },
      made: { type: 'created', name: 'Made' },
      changed: { type: 'updated', name: 'Changed' },
      total: { type: 'snapshot', name: 'Total', origin: 'formula' },
    })
    expect(properties.map((item) => item.type)).toEqual([
      'text',
      'number',
      'select',
      'multi_select',
      'date',
      'checkbox',
      'url',
      'email',
      'phone',
      'relation',
      'files',
      'created',
      'updated',
      'snapshot',
    ])
    expect(properties.find((item) => item.id === 'total')?.origin).toBe('formula')
  })

  it('keeps equality filters that New can store', () => {
    const made = property({ id: 'made', type: 'created', name: 'Made' })
    expect(
      propsFromFilters(
        [status, rating, made],
        [
          { property: 'status', operator: 'eq', value: 'open' },
          { property: 'rating', operator: 'gt', value: 2 },
          { property: 'made', operator: 'eq', value: '2026-01-01T00:00:00.000Z' },
        ],
      ),
    ).toEqual({ status: 'open' })
  })

  it('groups a board by select and leaves the rest in none', () => {
    const columns = boardColumns(status, [
      row('document-open', { status: 'open' }),
      row('document-done', { status: 'done' }),
      row('document-other', { status: 'later' }),
    ])
    expect(columns.map((column) => [column.id, column.rows.map((item) => item.id)])).toEqual([
      ['open', ['document-open']],
      ['done', ['document-done']],
      ['none', ['document-other']],
    ])
  })

  it('filters, sorts, and windows 3000 rows inside one frame', () => {
    const rows = Array.from({ length: 3000 }, (_, index) =>
      row(
        `document-row-${index}`,
        { status: index % 2 === 0 ? 'open' : 'done', rating: index },
        String(index).padStart(5, '0'),
      ),
    )
    const view: ViewDef = {
      ...table,
      filters: [{ property: 'status', operator: 'eq', value: 'open' }],
      sorts: [{ property: 'rating', direction: 'desc' }],
    }
    const started = performance.now()
    const matched = queryRows(rows, [status, rating], view)
    const range = visibleRange(2000 * 40, 400, rows.length)
    expect(performance.now() - started).toBeLessThan(50)
    expect(matched).toHaveLength(1500)
    expect(matched[0]?.id).toBe('document-row-2998')
    expect(range).toEqual({ start: 1994, end: 2016 })
  })
})
