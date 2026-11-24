import { StateEffect, StateField, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import {
  findDocumentLinks,
  matchTitle,
  type DrawnLink,
  type LinkTarget,
} from '../../../shared/document-links'
import { openDocumentTab } from '../commands'
import { rangeIsSource } from '../preview/source'
import { insertCreatedDocument, linkCompletion } from './complete'
import './links.css'
import { linkTargetsField, sameLinkTargets, setLinkTargets } from './targets'

const toggleOffer = StateEffect.define<number>()

const offerField = StateField.define<ReadonlySet<number>>({
  create: () => new Set<number>(),
  update(value, transaction) {
    let next = value
    if (transaction.docChanged) {
      const mapped = new Set<number>()
      for (const pos of value) mapped.add(transaction.changes.mapPos(pos, 1))
      next = mapped
    }
    for (const effect of transaction.effects) {
      if (!effect.is(toggleOffer)) continue
      const toggled = new Set(next)
      if (toggled.has(effect.value)) toggled.delete(effect.value)
      else toggled.add(effect.value)
      next = toggled
    }
    return next
  },
})

type Choice = { readonly label: string; readonly id: string | null }

/** Pushes the titles completion and the link widgets can resolve. */
export function setDocumentLinkTargets(view: EditorView, targets: readonly LinkTarget[]): void {
  const current = view.state.field(linkTargetsField, false) ?? []
  if (sameLinkTargets(current, targets)) return
  view.dispatch({ effects: setLinkTargets.of(targets) })
}

/** Draws id links and wiki links, and completes `[[`. */
export function documentLinks(): Extension {
  return [linkTargetsField, offerField, linkPlugin, linkCompletion()]
}

const linkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildLinks(view)
    }

    update(update: ViewUpdate): void {
      const effects = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setLinkTargets) || effect.is(toggleOffer)),
      )
      if (!update.docChanged && !update.selectionSet && !effects) return
      this.decorations = buildLinks(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

function buildLinks(view: EditorView): DecorationSet {
  const targets = view.state.field(linkTargetsField)
  const offered = view.state.field(offerField)
  const ranges: { from: number; to: number; deco: Decoration }[] = []
  for (const link of findDocumentLinks(view.state.doc.toString())) {
    if (rangeIsSource(view.state, link.from, link.to)) continue
    const drawn = drawOf(link, targets)
    ranges.push({
      from: link.from,
      to: link.to,
      deco: Decoration.replace({
        widget: new DocumentLinkWidget(
          drawn.text,
          drawn.id,
          link.wiki,
          link.from,
          link.to - link.from,
          offered.has(link.from),
          drawn.choices,
        ),
      }),
    })
  }
  if (ranges.length === 0) return Decoration.none
  return Decoration.set(ranges.map((range) => range.deco.range(range.from, range.to)))
}

function drawOf(
  link: DrawnLink,
  targets: readonly LinkTarget[],
): { text: string; id: string | null; choices: readonly Choice[] } {
  if (link.id) {
    const target = targets.find((item) => item.id === link.id)
    return { text: display(target ? target.title : link.label), id: link.id, choices: [] }
  }
  const title = link.wiki ?? link.label
  const match = matchTitle(title, targets)
  if (match.status === 'one') {
    const target = targets.find((item) => item.id === match.id)
    return { text: display(target?.title ?? title), id: match.id, choices: [] }
  }
  if (match.status === 'many') {
    const choices = match.ids.flatMap((id) => {
      const target = targets.find((item) => item.id === id)
      return target ? [{ label: display(target.title), id: target.id }] : []
    })
    return { text: display(title), id: null, choices }
  }
  return {
    text: display(title),
    id: null,
    choices: [{ label: `Create document "${title}"`, id: null }],
  }
}

function display(title: string): string {
  const trimmed = title.trim()
  return trimmed.length > 0 ? trimmed : 'Untitled'
}

class DocumentLinkWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly targetId: string | null,
    readonly wiki: string | null,
    readonly from: number,
    readonly length: number,
    readonly open: boolean,
    readonly choices: readonly Choice[],
  ) {
    super()
  }

  override eq(other: DocumentLinkWidget): boolean {
    return (
      other.text === this.text &&
      other.targetId === this.targetId &&
      other.wiki === this.wiki &&
      other.from === this.from &&
      other.length === this.length &&
      other.open === this.open &&
      sameChoices(other.choices, this.choices)
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span')
    wrap.className = 'cm-md-doc-link-wrap'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = this.targetId ? 'cm-md-doc-link' : 'cm-md-doc-link cm-md-doc-link-unresolved'
    button.textContent = this.text
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (this.targetId) {
        openDocumentTab(this.targetId, event.metaKey || event.ctrlKey)
        return
      }
      view.dispatch({ effects: toggleOffer.of(this.from) })
    })
    wrap.append(button)
    if (this.open && this.choices.length > 0) {
      const menu = document.createElement('span')
      menu.className = 'cm-md-link-offer'
      for (const choice of this.choices) {
        const item = document.createElement('button')
        item.type = 'button'
        item.textContent = choice.label
        item.addEventListener('mousedown', (event) => {
          event.preventDefault()
          event.stopPropagation()
        })
        item.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          if (choice.id) {
            openDocumentTab(choice.id, event.metaKey || event.ctrlKey)
            return
          }
          if (this.wiki === null) return
          const insert = insertCreatedDocument(this.wiki)
          view.dispatch({
            changes: { from: this.from, to: this.from + this.length, insert },
            selection: { anchor: this.from + insert.length },
          })
        })
        menu.append(item)
      }
      wrap.append(menu)
    }
    return wrap
  }

  override ignoreEvent(): boolean {
    return true
  }
}

function sameChoices(left: readonly Choice[], right: readonly Choice[]): boolean {
  if (left.length !== right.length) return false
  return left.every((choice, index) => {
    const other = right[index]
    return other?.id === choice.id && other.label === choice.label
  })
}
