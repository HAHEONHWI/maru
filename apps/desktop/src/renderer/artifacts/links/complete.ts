import {
  autocompletion,
  pickedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { nextPosition } from '../../../shared/document-tree'
import { documentLink, type LinkTarget } from '../../../shared/document-links'
import { nfc } from '../../../shared/nfc'
import { listDocuments } from '../catalog'
import { getDocumentsApi } from '../client'
import { newDocumentId, setDocumentAlert } from '../commands'
import { linkTargetsField } from './targets'

const OPEN = /\[\[[^[\]\n]{0,200}$/

/** `[[` completion over cached titles and aliases. Create is the last item. */
export function linkCompletionSource(context: CompletionContext): CompletionResult | null {
  const match = context.matchBefore(OPEN)
  if (!match || match.text.length < 2) return null
  const targets = context.state.field(linkTargetsField, false) ?? []
  const query = nfc(match.text.slice(2))
  const options: Completion[] = []
  for (const target of targets) {
    if (includesFolded(target.title, query))
      options.push(optionFor(target, target.title || 'Untitled'))
    for (const alias of target.aliases) {
      if (!includesFolded(alias, query)) continue
      options.push(optionFor(target, alias, target.title || 'Untitled'))
    }
  }
  options.sort((left, right) => left.label.localeCompare(right.label))
  options.push({
    label: `Create "${query}"`,
    apply: (view, completion, from, to) => {
      insertLink(view, completion, from, to, insertCreatedDocument(query))
    },
  })
  return {
    from: match.from,
    to: context.pos,
    options: options.slice(-51),
    filter: false,
    validFor: /^\[\[[^[\]\n]*$/,
  }
}

export function linkCompletion(): Extension {
  return autocompletion({ override: [linkCompletionSource], activateOnTyping: true, icons: false })
}

function optionFor(target: LinkTarget, label: string, detail?: string): Completion {
  const insert = documentLink(target.title || 'Untitled', target.id)
  return {
    label,
    ...(detail && detail !== label ? { detail } : {}),
    apply: (view, completion, from, to) => insertLink(view, completion, from, to, insert),
  }
}

function insertLink(
  view: EditorView,
  completion: Completion,
  from: number,
  to: number,
  insert: string,
): void {
  let end = to
  if (view.state.doc.sliceString(end, end + 2) === ']]') end += 2
  view.dispatch({
    changes: { from, to: end, insert },
    selection: { anchor: from + insert.length },
    annotations: pickedCompletion.of(completion),
  })
}

function includesFolded(value: string, query: string): boolean {
  if (query.length === 0) return true
  return nfc(value).toLowerCase().includes(query.toLowerCase())
}

/** Inserts an id link now and creates the page in the background. */
export function insertCreatedDocument(title: string): string {
  const id = newDocumentId()
  const label = title.trim() === '' ? 'Untitled' : title
  void getDocumentsApi()
    .create({
      id,
      kind: 'page',
      parent: null,
      position: nextPosition(listDocuments(), null),
      key: crypto.randomUUID(),
      title,
    })
    .then((result) => {
      if (!result.ok) setDocumentAlert(result.message)
    })
  return documentLink(label, id)
}
