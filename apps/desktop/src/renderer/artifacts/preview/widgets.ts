import { StateEffect, StateField } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'

export const toggleDetails = StateEffect.define<number>()

/** Block starts (document positions) whose details widget is open. Closed is the default. */
export const detailsOpen = StateField.define<ReadonlySet<number>>({
  create: () => new Set(),
  update(open, transaction) {
    let next = open
    if (transaction.docChanged) {
      const mapped = new Set<number>()
      for (const pos of open) mapped.add(transaction.changes.mapPos(pos, 1))
      next = mapped
    }
    for (const effect of transaction.effects) {
      if (!effect.is(toggleDetails)) continue
      const toggled = new Set(next)
      if (toggled.has(effect.value)) toggled.delete(effect.value)
      else toggled.add(effect.value)
      next = toggled
    }
    return next
  },
})

export class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super()
  }

  override eq(other: TaskWidget): boolean {
    return other.checked === this.checked
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.checked
    box.className = 'cm-md-task'
    box.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const pos = view.posAtDOM(box, 0)
      const current = view.state.doc.sliceString(pos, pos + 3)
      if (!/^\[[ xX]\]$/.test(current)) return
      const insert = /^\[[xX]\]$/.test(current) ? '[ ]' : '[x]'
      view.dispatch({ changes: { from: pos, to: pos + 3, insert } })
    })
    return box
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'pointerdown'
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super()
  }

  override eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt
  }

  toDOM(): HTMLElement {
    const image = document.createElement('img')
    image.className = 'cm-md-image'
    image.alt = this.alt
    image.src = this.src
    return image
  }

  override ignoreEvent(): boolean {
    return false
  }
}

export class TableWidget extends WidgetType {
  constructor(
    readonly header: readonly string[],
    readonly rows: readonly (readonly string[])[],
    readonly align: readonly ('left' | 'right' | 'center')[],
  ) {
    super()
  }

  override eq(other: TableWidget): boolean {
    return other.key === this.key
  }

  private get key(): string {
    return JSON.stringify({ header: this.header, rows: this.rows, align: this.align })
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-table-wrap'
    const table = document.createElement('table')
    table.className = 'cm-md-table'
    const head = document.createElement('thead')
    const headRow = document.createElement('tr')
    this.header.forEach((text, index) => {
      const cell = document.createElement('th')
      cell.textContent = text
      cell.style.textAlign = this.align[index] ?? 'left'
      headRow.append(cell)
    })
    head.append(headRow)
    const body = document.createElement('tbody')
    for (const row of this.rows) {
      const line = document.createElement('tr')
      row.forEach((text, index) => {
        const cell = document.createElement('td')
        cell.textContent = text
        cell.style.textAlign = this.align[index] ?? 'left'
        line.append(cell)
      })
      body.append(line)
    }
    table.append(head, body)
    wrap.append(table)
    return wrap
  }
}

export class DetailsWidget extends WidgetType {
  constructor(
    readonly at: number,
    readonly summary: string,
    readonly body: string,
    readonly open: boolean,
  ) {
    super()
  }

  override eq(other: DetailsWidget): boolean {
    return (
      other.at === this.at &&
      other.summary === this.summary &&
      other.body === this.body &&
      other.open === this.open
    )
  }

  toDOM(view: EditorView): HTMLElement {
    const details = document.createElement('details')
    details.className = 'cm-md-details'
    if (this.open) details.open = true
    const summary = document.createElement('summary')
    summary.textContent = this.summary
    summary.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      view.dispatch({ effects: toggleDetails.of(view.posAtDOM(details, 0)) })
    })
    details.append(summary)
    if (this.open) {
      const body = document.createElement('div')
      body.className = 'cm-md-details-body'
      body.textContent = this.body
      details.append(body)
    }
    return details
  }

  override ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown' || event.type === 'pointerdown'
  }
}
