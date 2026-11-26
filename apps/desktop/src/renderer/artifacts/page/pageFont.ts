import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { registerDocumentEditorExtension } from '../extensions'

const codeFont = Decoration.mark({ class: 'cm-page-code' })

/** Monospace only on code spans and fenced code. The rest of the page stays the UI font. */
const pageCodeFont = StateField.define<DecorationSet>({
  create: buildCodeFont,
  update(decorations, transaction) {
    if (!transaction.docChanged) return decorations.map(transaction.changes)
    return buildCodeFont(transaction.state)
  },
  provide: (field) => EditorView.decorations.from(field),
})

function buildCodeFont(state: EditorState): DecorationSet {
  const ranges: { from: number; to: number }[] = []
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== 'InlineCode' && node.name !== 'FencedCode' && node.name !== 'CodeBlock') {
        return undefined
      }
      if (node.to > node.from) ranges.push({ from: node.from, to: node.to })
      return false
    },
  })
  ranges.sort((left, right) => left.from - right.from || left.to - right.to)
  const builder = new RangeSetBuilder<Decoration>()
  let last = -1
  for (const range of ranges) {
    if (range.from < last) continue
    builder.add(range.from, range.to, codeFont)
    last = range.to
  }
  return builder.finish()
}

registerDocumentEditorExtension(pageCodeFont)
