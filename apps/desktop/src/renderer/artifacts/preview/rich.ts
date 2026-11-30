import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { pushFrontMatter, type RichRange } from './frontMatter'
import { pushMath } from './math'
import { pushDiagram } from './diagram'
import { reparsed } from './reparsed'
import './rich.css'

function buildRich(state: import('@codemirror/state').EditorState): DecorationSet {
  const ranges: RichRange[] = []
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'FrontMatter') {
        pushFrontMatter(state, node, ranges)
        return false
      }
      if (node.name === 'BlockMath' || node.name === 'InlineMath') {
        pushMath(state, node, ranges)
        return false
      }
      if (node.name === 'FencedCode') {
        pushDiagram(state, node, ranges)
        return false
      }
      return undefined
    },
  })
  ranges.sort((a, b) => a.from - b.from || a.to - b.to)
  const builder = new RangeSetBuilder<Decoration>()
  let last = -1
  for (const range of ranges) {
    if (range.from < last || range.to < range.from) continue
    builder.add(range.from, range.to, range.deco)
    last = range.to
  }
  return builder.finish()
}

export const richDecorations = StateField.define<DecorationSet>({
  create: buildRich,
  update(decorations, transaction) {
    if (!transaction.docChanged && !transaction.selection && !reparsed(transaction)) {
      return decorations
    }
    return buildRich(transaction.state)
  },
  provide: (field) => EditorView.decorations.from(field),
})

export function richPreview(): Extension {
  return richDecorations
}
