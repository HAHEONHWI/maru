import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { GFM } from '@lezer/markdown'
import type { Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, keymap } from '@codemirror/view'

const registered: Extension[] = []

/**
 * Later document features (preview, links, collections) add CodeMirror extensions here.
 * yCollab stays on the editor that owns the Y.Text, not in this list.
 */
export function registerDocumentEditorExtension(extension: Extension): () => void {
  registered.push(extension)
  return () => {
    const index = registered.lastIndexOf(extension)
    if (index >= 0) registered.splice(index, 1)
  }
}

export function documentEditorExtensions(): Extension[] {
  return [
    markdown({ extensions: GFM }),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    drawSelection(),
    highlightActiveLine(),
    keymap.of(defaultKeymap.filter((binding) => !historyKeymap.includes(binding))),
    EditorView.lineWrapping,
    EditorView.theme({
      '&': {
        height: '100%',
        backgroundColor: 'transparent',
        color: 'var(--text)',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.5',
      },
      '.cm-content': { caretColor: 'var(--text)', padding: '8px 0' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
      '&.cm-focused': { outline: 'none' },
      '.cm-activeLine': { backgroundColor: 'var(--surface-1)' },
    }),
    ...registered,
  ]
}
