import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common'
import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateField, type ChangeSet, type EditorState } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'
import { previewRefresh } from '../links/pendingPreview'
import { documentMediaSignature, previewImageSource } from './mediaUrl'
import { notePreviewWork } from './previewWork'
import { richDecorations } from './rich'
import { rangeIsSource } from './source'
import {
  DetailsWidget,
  ImageWidget,
  TableWidget,
  TaskWidget,
  detailsOpen,
  toggleDetails,
} from './widgets'

const HIDE = Decoration.replace({})

type Piece = {
  from: number
  to: number
  deco: Decoration
  replace: boolean
  className?: string
}

type BlockRange = { from: number; to: number }

type Align = 'left' | 'right' | 'center'

const HEADING = /^ATXHeading([1-6])$/

function cellsOf(node: SyntaxNode): SyntaxNode[] {
  return node.getChildren('TableCell')
}

function cellText(state: EditorState, node: SyntaxNode): string {
  return state.doc.sliceString(node.from, node.to).trim()
}

function plainText(value: string): string {
  return value
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function detailsContent(source: string): { summary: string; body: string } {
  const summary = plainText(/<summary>([\s\S]*?)<\/summary>/i.exec(source)?.[1] ?? '')
  const body = plainText(
    source.replace(/<summary>[\s\S]*?<\/summary>/i, '').replace(/<\/?details\b[^>]*>/gi, ''),
  )
  return { summary, body }
}

function isDetails(state: EditorState, node: SyntaxNodeRef): boolean {
  if (node.type.name !== 'HTMLBlock') return false
  const source = state.doc.sliceString(node.from, node.to)
  return /^\s*<details\b/i.test(source) && /<\/details>/i.test(source)
}

function blockSpan(state: EditorState, from: number, to: number): BlockRange | null {
  if (from >= to) return null
  const start = state.doc.lineAt(from)
  const end = state.doc.lineAt(to - 1)
  if (state.doc.sliceString(start.from, from).trim() !== '') return null
  if (to <= end.to && state.doc.sliceString(to, end.to).trim() !== '') return null
  return { from: start.from, to: end.to }
}

function alignmentsOf(state: EditorState, table: SyntaxNode, count: number): Align[] {
  const header = table.getChild('TableHeader')
  const rule = table
    .getChildren('TableDelimiter')
    .find((node) => (header ? node.from > header.to : true))
  const parts = rule
    ? state.doc
        .sliceString(rule.from, rule.to)
        .split('|')
        .map((part) => part.trim())
        .filter((part) => part !== '')
    : []
  return Array.from({ length: count }, (_, index) => {
    const cell = parts[index] ?? ''
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center'
    if (cell.endsWith(':')) return 'right'
    return 'left'
  })
}

function pushBlock(
  state: EditorState,
  node: SyntaxNodeRef,
  pieces: Piece[],
  open: ReadonlySet<number>,
): void {
  if (node.type.name !== 'Table' && !isDetails(state, node)) return
  if (rangeIsSource(state, node.from, node.to)) return
  const span = blockSpan(state, node.from, node.to)
  if (!span) return
  if (node.type.name === 'Table') {
    const header = node.node.getChild('TableHeader')
    if (!header) return
    const headerCells = cellsOf(header).map((cell) => cellText(state, cell))
    const rows = node.node
      .getChildren('TableRow')
      .map((row) => cellsOf(row).map((cell) => cellText(state, cell)))
    pieces.push({
      from: span.from,
      to: span.to,
      replace: true,
      deco: Decoration.replace({
        block: true,
        widget: new TableWidget(
          headerCells,
          rows,
          alignmentsOf(state, node.node, headerCells.length),
        ),
      }),
    })
    return
  }
  const content = detailsContent(state.doc.sliceString(node.from, node.to))
  pieces.push({
    from: span.from,
    to: span.to,
    replace: true,
    deco: Decoration.replace({
      block: true,
      widget: new DetailsWidget(span.from, content.summary, content.body, open.has(span.from)),
    }),
  })
}

/** True for nodes that can contain a table or an HTML block. */
function mayHoldBlock(name: string): boolean {
  return (
    name === 'Document' ||
    name === 'Blockquote' ||
    name === 'BulletList' ||
    name === 'OrderedList' ||
    name === 'ListItem'
  )
}

function buildBlockDecorations(state: EditorState): DecorationSet {
  notePreviewWork('block', state.doc.length)
  const open = state.field(detailsOpen, false) ?? new Set<number>()
  const pieces: Piece[] = []
  syntaxTree(state).iterate({
    enter: (node) => {
      const name = node.type.name
      if (name === 'Table' || name === 'HTMLBlock') {
        pushBlock(state, node, pieces, open)
        return false
      }
      return mayHoldBlock(name)
    },
  })
  return finish(pieces)
}

/** A plain character cannot create a table or a details block when none is open. */
function changeTouches(
  start: EditorState,
  changes: ChangeSet,
  needle: (text: string) => boolean,
): boolean {
  let found = false
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (found) return
    if (needle(inserted.toString()) || needle(start.doc.sliceString(fromA, toA))) found = true
  })
  return found
}

export const blockDecorations = StateField.define<DecorationSet>({
  create: buildBlockDecorations,
  update(decorations, transaction) {
    const toggled = transaction.effects.some((effect) => effect.is(toggleDetails))
    if (!toggled && !transaction.docChanged && decorations.size === 0) return decorations
    if (
      !toggled &&
      decorations.size === 0 &&
      transaction.docChanged &&
      !changeTouches(transaction.startState, transaction.changes, (text) => /[|<\n]/.test(text))
    ) {
      return decorations
    }
    if (!toggled && !transaction.docChanged && !transaction.selection) {
      return decorations.map(transaction.changes)
    }
    return buildBlockDecorations(transaction.state)
  },
  provide: (field) => EditorView.decorations.from(field),
})

function covered(from: number, blocks: readonly BlockRange[]): boolean {
  return blocks.some((block) => from >= block.from && from < block.to)
}

/** Block widgets already record the ranges inline preview must skip. */
function collectRanges(decorations: DecorationSet | undefined, ranges: BlockRange[]): void {
  if (!decorations || decorations.size === 0) return
  decorations.between(0, Number.POSITIVE_INFINITY, (from, to) => {
    if (from < to) ranges.push({ from, to })
  })
}

function blockRanges(state: EditorState): BlockRange[] {
  const ranges: BlockRange[] = []
  collectRanges(state.field(blockDecorations, false), ranges)
  collectRanges(state.field(richDecorations, false), ranges)
  return ranges
}

function hide(pieces: Piece[], from: number, to: number): void {
  if (from < to) pieces.push({ from, to, deco: HIDE, replace: true })
}

function mark(pieces: Piece[], from: number, to: number, className: string): void {
  if (from < to) pieces.push({ from, to, deco: HIDE, replace: false, className })
}

/** Keep a mark off inline math so the math widget can replace that span. */
function markExceptMath(
  node: SyntaxNode,
  pieces: Piece[],
  from: number,
  to: number,
  className: string,
): void {
  const holes: { from: number; to: number }[] = []
  node.cursor().iterate((child) => {
    if (child.name === 'InlineMath' && child.from < to && child.to > from) {
      holes.push({ from: child.from, to: child.to })
      return false
    }
    return undefined
  })
  if (holes.length === 0) {
    mark(pieces, from, to, className)
    return
  }
  holes.sort((a, b) => a.from - b.from)
  let cursor = from
  for (const hole of holes) {
    mark(pieces, cursor, Math.max(cursor, hole.from), className)
    cursor = Math.max(cursor, hole.to)
  }
  mark(pieces, cursor, to, className)
}

function bracketText(state: EditorState, node: SyntaxNodeRef): string {
  return /!?\[([^\]]*)\]/.exec(state.doc.sliceString(node.from, node.to))?.[1] ?? ''
}

function pushHeading(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  const level = HEADING.exec(node.type.name)?.[1]
  if (!level) return
  const hashes = node.node.getChild('HeaderMark')
  if (!hashes) return
  let contentFrom = hashes.to
  if (state.doc.sliceString(contentFrom, contentFrom + 1) === ' ') contentFrom += 1
  const className = `cm-md-h${level}`
  const source = rangeIsSource(state, node.from, node.to)
  if (!source && contentFrom < node.to) hide(pieces, hashes.from, contentFrom)
  if (contentFrom < node.to) markExceptMath(node.node, pieces, contentFrom, node.to, className)
  else if (source) markExceptMath(node.node, pieces, hashes.from, contentFrom, className)
}

function pushMarks(
  state: EditorState,
  node: SyntaxNodeRef,
  pieces: Piece[],
  markName: string,
  className: string,
): void {
  const marks = node.node.getChildren(markName)
  const open = marks[0]
  const close = marks[1]
  if (!open || !close || open.to >= close.from) return
  markExceptMath(node.node, pieces, open.to, close.from, className)
  if (rangeIsSource(state, node.from, node.to)) return
  hide(pieces, open.from, open.to)
  hide(pieces, close.from, close.to)
}

function pushLink(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  if (isDocumentUrl(state, node)) return
  const raw = state.doc.sliceString(node.from, node.to)
  if (/^\[![\w-]+\]$/.test(raw)) return
  const marks = node.node.getChildren('LinkMark')
  const open = marks[0]
  const close = marks[1]
  if (!open || !close || open.to >= close.from) return
  markExceptMath(node.node, pieces, open.to, close.from, 'cm-md-link')
  if (rangeIsSource(state, node.from, node.to)) return
  hide(pieces, open.from, open.to)
  hide(pieces, close.from, node.to)
}

function isDocumentUrl(state: EditorState, node: SyntaxNodeRef): boolean {
  const url = node.node.getChild('URL')
  if (!url) return false
  return state.doc.sliceString(url.from, url.to).startsWith('maru://document/')
}

function pushImage(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  if (isDocumentUrl(state, node)) return
  if (rangeIsSource(state, node.from, node.to)) return
  const url = node.node.getChild('URL')
  if (!url) return
  const src = previewImageSource(
    state.doc.sliceString(url.from, url.to),
    state.facet(documentMediaSignature),
  )
  if (!src) return
  pieces.push({
    from: node.from,
    to: node.to,
    replace: true,
    deco: Decoration.replace({ widget: new ImageWidget(src, bracketText(state, node)) }),
  })
}

function pushTask(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  const task = node.node.getChild('Task')
  const listMark = node.node.getChild('ListMark')
  const marker = task?.getChild('TaskMarker')
  if (!task || !listMark || !marker) return
  if (rangeIsSource(state, listMark.from, marker.to)) return
  const checked = state.doc.sliceString(marker.from, marker.to).toLowerCase() === '[x]'
  hide(pieces, listMark.from, marker.from)
  pieces.push({
    from: marker.from,
    to: marker.to,
    replace: true,
    deco: Decoration.replace({ widget: new TaskWidget(checked) }),
  })
}

function pushRule(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  if (rangeIsSource(state, node.from, node.to)) return
  mark(pieces, node.from, node.to, 'cm-md-hr')
}

function calloutAt(
  state: EditorState,
  node: SyntaxNodeRef,
): { type: string; from: number; to: number } | null {
  const first = node.node.getChild('QuoteMark')
  if (!first) return null
  const line = state.doc.lineAt(first.from)
  let at = first.to
  if (state.doc.sliceString(at, at + 1) === ' ') at += 1
  const match = /^\[!([\w-]+)\]/.exec(state.doc.sliceString(at, line.to))
  if (!match?.[1]) return null
  return { type: match[1].toLowerCase(), from: at, to: at + match[0].length }
}

/** Quote marks sit on the block and again inside the paragraph that follows a marker. */
function eachQuoteMark(node: SyntaxNode, visit: (from: number, to: number) => void): void {
  const cursor = node.cursor()
  if (!cursor.firstChild()) return
  for (;;) {
    if (cursor.from < node.from || cursor.to > node.to) return
    if (cursor.name === 'QuoteMark') visit(cursor.from, cursor.to)
    if (!cursor.next()) return
  }
}

function pushQuote(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): void {
  eachQuoteMark(node.node, (from, to) => {
    if (rangeIsSource(state, from, to)) return
    let end = to
    if (state.doc.sliceString(end, end + 1) === ' ') end += 1
    hide(pieces, from, end)
  })
  const callout = calloutAt(state, node)
  if (!callout || rangeIsSource(state, callout.from, callout.to)) return
  let to = callout.to
  if (state.doc.sliceString(to, to + 1) === ' ') to += 1
  hide(pieces, callout.from, to)
}

function pushInline(state: EditorState, node: SyntaxNodeRef, pieces: Piece[]): boolean {
  const name = node.type.name
  if (
    name === 'Table' ||
    name === 'HTMLBlock' ||
    name === 'InlineMath' ||
    name === 'BlockMath' ||
    name === 'FrontMatter'
  ) {
    return false
  }
  if (HEADING.test(name)) {
    pushHeading(state, node, pieces)
    return true
  }
  if (name === 'StrongEmphasis') {
    pushMarks(state, node, pieces, 'EmphasisMark', 'cm-md-strong')
    return false
  }
  if (name === 'Emphasis') {
    pushMarks(state, node, pieces, 'EmphasisMark', 'cm-md-em')
    return false
  }
  if (name === 'Strikethrough') {
    pushMarks(state, node, pieces, 'StrikethroughMark', 'cm-md-strike')
    return false
  }
  if (name === 'InlineCode') {
    pushMarks(state, node, pieces, 'CodeMark', 'cm-md-code')
    return false
  }
  if (name === 'Link') {
    pushLink(state, node, pieces)
    return false
  }
  if (name === 'Image') {
    pushImage(state, node, pieces)
    return false
  }
  if (name === 'ListItem' && node.node.getChild('Task')) {
    pushTask(state, node, pieces)
    return false
  }
  if (name === 'HorizontalRule') {
    pushRule(state, node, pieces)
    return false
  }
  if (name === 'Blockquote') {
    pushQuote(state, node, pieces)
    return true
  }
  return true
}

const ACROSS =
  /^(?:Blockquote|StrongEmphasis|Emphasis|Strikethrough|InlineCode|Link|Image|ListItem|HorizontalRule|ATXHeading[1-6])$/

function scanInline(
  view: EditorView,
  from: number,
  to: number,
  blocks: readonly BlockRange[],
  pieces: Piece[],
): void {
  notePreviewWork('inline', to - from)
  syntaxTree(view.state).iterate({
    from,
    to,
    enter: (node) => {
      if (covered(node.from, blocks)) return false
      return pushInline(view.state, node, pieces)
    },
  })
}

/** Grow a line span to cover a decorated node that starts outside it, such as a callout. */
function expandSpan(
  state: EditorState,
  from: number,
  to: number,
  guard = 0,
): { from: number; to: number } {
  if (guard > 8) return { from, to }
  let start = from
  let end = to
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      const name = node.type.name
      if (ACROSS.test(name)) {
        if (node.from < start) start = node.from
        if (node.to > end) end = node.to
        return name === 'Blockquote' || name === 'ListItem'
      }
      return mayHoldBlock(name) || name === 'Paragraph'
    },
  })
  if (start === from && end === to) return { from, to }
  return expandSpan(state, start, end, guard + 1)
}

function changedSpans(update: ViewUpdate): { from: number; to: number }[] {
  const state = update.state
  const spans: { from: number; to: number }[] = []
  const add = (from: number, to: number) => {
    const doc = state.doc.length
    const startPos = Math.max(0, Math.min(from, doc))
    const endPos = Math.max(0, Math.min(to > from ? to - 1 : from, doc))
    spans.push(expandSpan(state, state.doc.lineAt(startPos).from, state.doc.lineAt(endPos).to))
  }
  if (update.docChanged)
    update.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => add(fromB, toB))
  if (update.selectionSet || update.docChanged) {
    for (const range of state.selection.ranges) add(range.from, range.to)
    for (const range of update.startState.selection.ranges) {
      add(update.changes.mapPos(range.from), update.changes.mapPos(range.to))
    }
  }
  spans.sort((a, b) => a.from - b.from || a.to - b.to)
  const merged: { from: number; to: number }[] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to)
    else merged.push({ from: span.from, to: span.to })
  }
  return merged
}

function rangesFrom(pieces: Piece[]): { from: number; to: number; value: Decoration }[] {
  const set = finish(pieces)
  const ranges: { from: number; to: number; value: Decoration }[] = []
  set.between(0, Number.POSITIVE_INFINITY, (from, to, value) => {
    ranges.push({ from, to, value })
  })
  return ranges
}

function buildInline(view: EditorView): DecorationSet {
  const pieces: Piece[] = []
  scanInline(view, 0, view.state.doc.length, blockRanges(view.state), pieces)
  return finish(pieces)
}

export const inlineDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildInline(view)
    }

    update(update: ViewUpdate): void {
      const refresh = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(previewRefresh)),
      )
      if (refresh) {
        this.decorations = buildInline(update.view)
        return
      }
      if (!update.docChanged && !update.selectionSet) return
      const blocks = blockRanges(update.view.state)
      let decorations = this.decorations.map(update.changes)
      const spans = changedSpans(update)
      for (const span of spans) {
        const pieces: Piece[] = []
        scanInline(update.view, span.from, span.to, blocks, pieces)
        decorations = decorations.update({
          filterFrom: span.from,
          filterTo: span.to,
          filter: () => false,
          add: rangesFrom(pieces),
          sort: true,
        })
      }
      this.decorations = decorations
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

function quoteClass(type: string | null): string {
  if (!type) return 'cm-md-quote'
  const safe = /^[a-z0-9-]+$/.test(type) ? type : ''
  return safe === '' ? 'cm-md-callout' : `cm-md-callout cm-md-callout-${safe}`
}

function buildLines(state: EditorState): DecorationSet {
  notePreviewWork('line', state.doc.length)
  const classes = new Map<number, string>()
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.type.name !== 'Blockquote') return mayHoldBlock(node.type.name)
      const callout = calloutAt(state, node)
      const className = quoteClass(callout?.type ?? null)
      const start = state.doc.lineAt(node.from).number
      const end = state.doc.lineAt(node.to > node.from ? node.to - 1 : node.from).number
      for (let number = start; number <= end; number += 1) {
        const line = state.doc.line(number)
        const previous = classes.get(line.from)
        classes.set(line.from, previous ? `${previous} ${className}` : className)
      }
    },
  })
  const pieces: Piece[] = []
  for (const [from, className] of [...classes.entries()].sort((a, b) => a[0] - b[0])) {
    pieces.push({ from, to: from, deco: Decoration.line({ class: className }), replace: false })
  }
  return finish(pieces)
}

export const lineDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildLines(view.state)
    }

    update(update: ViewUpdate): void {
      if (!update.docChanged) return
      if (
        this.decorations.size === 0 &&
        !changeTouches(
          update.startState,
          update.changes,
          (text) => text.includes('>') || text.includes('\n'),
        )
      ) {
        return
      }
      this.decorations = buildLines(update.state)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

const CLASS_ORDER = [
  'cm-md-h1',
  'cm-md-h2',
  'cm-md-h3',
  'cm-md-h4',
  'cm-md-h5',
  'cm-md-h6',
  'cm-md-strong',
  'cm-md-em',
  'cm-md-strike',
  'cm-md-code',
  'cm-md-link',
  'cm-md-hr',
]

function mergeMarks(marks: { from: number; to: number; className: string }[]): {
  from: number
  to: number
  className: string
}[] {
  type Event = { at: number; open: boolean; className: string }
  const events: Event[] = []
  for (const mark of marks) {
    if (mark.from >= mark.to) continue
    events.push({ at: mark.from, open: true, className: mark.className })
    events.push({ at: mark.to, open: false, className: mark.className })
  }
  events.sort((a, b) => a.at - b.at || Number(a.open) - Number(b.open))
  const active = new Map<string, number>()
  const merged: { from: number; to: number; className: string }[] = []
  let cursor = -1
  const flush = (to: number) => {
    if (cursor < 0 || to <= cursor || active.size === 0) return
    const className = [...active.keys()]
      .sort((a, b) => CLASS_ORDER.indexOf(a) - CLASS_ORDER.indexOf(b))
      .join(' ')
    merged.push({ from: cursor, to, className })
  }
  for (const event of events) {
    if (event.at !== cursor) {
      flush(event.at)
      cursor = event.at
    }
    const count = active.get(event.className) ?? 0
    if (event.open) active.set(event.className, count + 1)
    else if (count <= 1) active.delete(event.className)
    else active.set(event.className, count - 1)
  }
  return merged
}

function subtractReplaces(
  mark: { from: number; to: number; className: string },
  replaces: readonly { from: number; to: number }[],
): { from: number; to: number; className: string }[] {
  const parts: { from: number; to: number; className: string }[] = []
  let from = mark.from
  for (const replace of replaces) {
    if (replace.to <= from) continue
    if (replace.from >= mark.to) break
    if (replace.from > from)
      parts.push({ from, to: Math.min(replace.from, mark.to), className: mark.className })
    from = Math.max(from, replace.to)
    if (from >= mark.to) return parts
  }
  if (from < mark.to) parts.push({ from, to: mark.to, className: mark.className })
  return parts
}

/** One decoration set. Marks that share a range combine; a replace wins over a mark. */
function finish(pieces: Piece[]): DecorationSet {
  const replaces: Piece[] = []
  const marks: { from: number; to: number; className: string }[] = []
  const points: Piece[] = []
  for (const piece of pieces) {
    if (piece.replace) replaces.push(piece)
    else if (piece.from === piece.to) points.push(piece)
    else if (piece.className)
      marks.push({ from: piece.from, to: piece.to, className: piece.className })
  }
  replaces.sort((a, b) => a.from - b.from || b.to - a.to)
  const kept: Piece[] = []
  let replaceEnd = -1
  for (const piece of replaces) {
    if (piece.from < replaceEnd) continue
    kept.push(piece)
    replaceEnd = piece.to
  }
  const ranges: { from: number; to: number; deco: Decoration }[] = kept.map((piece) => ({
    from: piece.from,
    to: piece.to,
    deco: piece.deco,
  }))
  for (const mark of mergeMarks(marks)) {
    for (const part of subtractReplaces(mark, kept)) {
      ranges.push({
        from: part.from,
        to: part.to,
        deco: Decoration.mark({ class: part.className }),
      })
    }
  }
  for (const piece of points) ranges.push({ from: piece.from, to: piece.to, deco: piece.deco })
  ranges.sort((a, b) => a.from - b.from || a.to - b.to)
  const builder = new RangeSetBuilder<Decoration>()
  let lastTo = -1
  for (const range of ranges) {
    if (range.from < lastTo) continue
    builder.add(range.from, range.to, range.deco)
    lastTo = range.to
  }
  return builder.finish()
}
