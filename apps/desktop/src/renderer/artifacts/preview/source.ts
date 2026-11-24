import type { EditorState } from '@codemirror/state'

/** True when the cursor or selection sits on any line that overlaps [from, to). */
export function rangeIsSource(state: EditorState, from: number, to: number): boolean {
  const start = state.doc.lineAt(from).from
  const end = state.doc.lineAt(to > from ? to - 1 : from).to
  for (const range of state.selection.ranges) {
    const selectedStart = state.doc.lineAt(range.from).from
    const selectedEnd = state.doc.lineAt(range.to).to
    if (selectedStart <= end && start <= selectedEnd) return true
  }
  return false
}
