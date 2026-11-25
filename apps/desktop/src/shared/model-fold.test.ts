import { describe, expect, it } from 'vitest'
import { foldModelMenu, toggleGroup } from './model-fold'

type Row = {
  id: string
  name: string
  group?: string
  status?: 'current' | 'legacy'
  isNew?: boolean
}

const models: Row[] = [
  { id: 'current-a', name: 'Current A', group: 'One', status: 'current', isNew: true },
  { id: 'old-a', name: 'Old A', group: 'One', status: 'legacy' },
  { id: 'old-b', name: 'Old B', group: 'One', status: 'legacy' },
  { id: 'current-b', name: 'Current B', group: 'Two', status: 'current' },
  { id: 'plain', name: 'Plain' },
]

function ids(rows: ReturnType<typeof foldModelMenu<Row>>): string[] {
  return rows.map((row) =>
    row.kind === 'model' ? row.model.id : `older:${row.group}:${row.count}`,
  )
}

describe('foldModelMenu', () => {
  it('keeps current models and a selected legacy model, and hides the rest', () => {
    const folded = foldModelMenu(models, new Set(['old-a']), new Set())
    expect(ids(folded)).toEqual(['current-a', 'old-a', 'older:One:2', 'current-b', 'plain'])
    expect(
      folded.find((row) => row.kind === 'model' && row.model.id === 'current-a'),
    ).toMatchObject({
      kind: 'model',
      model: { isNew: true },
    })
    expect(folded.find((row) => row.kind === 'older')).toMatchObject({ open: false, count: 2 })
  })

  it('shows every legacy model once when the group is open', () => {
    const open = foldModelMenu(models, new Set(['old-a']), new Set(['One']))
    expect(ids(open)).toEqual(['current-a', 'old-a', 'old-b', 'older:One:2', 'current-b', 'plain'])
    expect(open.filter((row) => row.kind === 'model' && row.model.id === 'old-a')).toHaveLength(1)
  })

  it('treats a model with no status as current', () => {
    const folded = foldModelMenu(models, new Set(), new Set())
    expect(ids(folded)).toContain('plain')
    expect(ids(folded)).not.toContain('old-a')
  })

  it('toggles a group open and closed', () => {
    const opened = toggleGroup(new Set(), 'One')
    expect([...opened]).toEqual(['One'])
    expect(toggleGroup(opened, 'One').size).toBe(0)
  })
})
