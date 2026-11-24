import type { NoteRecord } from '@chaeyn/maru-protocol'

export type NoteTreeNode = {
  readonly note: NoteRecord
  readonly children: readonly NoteTreeNode[]
}

/** Append-only sibling order. The first child is `a0`; each later one adds a `0`. */
export function positionAfter(position: string | null): string {
  if (position === null || position.length === 0) return 'a0'
  return `${position}0`
}

export function nextPosition(
  notes: readonly { readonly parent: string | null; readonly position: string }[],
  parent: string | null,
): string {
  let last: string | null = null
  for (const note of notes) {
    if (note.parent !== parent) continue
    if (last === null || note.position > last) last = note.position
  }
  return positionAfter(last)
}

export function makesCycle(
  notes: readonly NoteRecord[],
  id: string,
  parent: string | null,
): boolean {
  const byId = new Map(notes.map((note) => [note.id, note]))
  let cursor = parent
  const seen = new Set<string>()
  while (cursor !== null) {
    if (cursor === id) return true
    if (seen.has(cursor)) return false
    seen.add(cursor)
    cursor = byId.get(cursor)?.parent ?? null
  }
  return false
}

export function leavesCollection(
  notes: readonly NoteRecord[],
  id: string,
  parent: string | null,
): boolean {
  const note = notes.find((row) => row.id === id)
  if (!note || note.parent === null || note.parent === parent) return false
  const current = notes.find((row) => row.id === note.parent)
  return current?.kind === 'collection'
}

export function firstLine(value: string): string {
  const split = /[\r\n]/.exec(value)
  return split === null ? value : value.slice(0, split.index)
}

function isTrashed(note: NoteRecord): boolean {
  return note.trashedAt !== null
}

function byPosition(a: NoteRecord, b: NoteRecord): number {
  if (a.position < b.position) return -1
  if (a.position > b.position) return 1
  if (a.id < b.id) return -1
  if (a.id > b.id) return 1
  return 0
}

/** Live notes, nested by parent. A live child of a trashed parent stays visible at the root. */
export function noteTree(notes: readonly NoteRecord[]): NoteTreeNode[] {
  const live = notes.filter((note) => !isTrashed(note))
  const liveIds = new Set(live.map((note) => note.id))
  const children = new Map<string | null, NoteRecord[]>()
  for (const note of live) {
    const parent = note.parent !== null && liveIds.has(note.parent) ? note.parent : null
    const list = children.get(parent) ?? []
    list.push(note)
    children.set(parent, list)
  }
  const build = (parent: string | null): NoteTreeNode[] =>
    (children.get(parent) ?? []).sort(byPosition).map((note) => ({
      note,
      children: build(note.id),
    }))
  return build(null)
}

export function recentNotes(notes: readonly NoteRecord[], limit = 8): NoteRecord[] {
  return notes
    .filter((note) => !isTrashed(note))
    .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
    .slice(0, limit)
}

export function inboxNote(notes: readonly NoteRecord[]): NoteRecord | null {
  return (
    notes.find((note) => !isTrashed(note) && note.parent === null && note.title === 'Inbox') ?? null
  )
}

export function trashedNotes(notes: readonly NoteRecord[]): NoteRecord[] {
  return notes.filter(isTrashed).sort(byPosition)
}
