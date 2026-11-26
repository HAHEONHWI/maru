import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search } from '@codemirror/search'
import { GFM } from '@lezer/markdown'
import type { Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, keymap } from '@codemirror/view'
import { frontMatterMarkdown } from './preview/frontMatter'
import { mathMarkdown } from './preview/math'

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
    markdown({
      codeLanguages: languages,
      extensions: [GFM, frontMatterMarkdown, mathMarkdown],
    }),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    drawSelection(),
    highlightActiveLine(),
    keymap.of(defaultKeymap.filter((binding) => !historyKeymap.includes(binding))),
    search({ top: true }),
    highlightSelectionMatches(),
    EditorView.lineWrapping,
    EditorView.theme({
      '&': {
        height: 'auto',
        backgroundColor: 'transparent',
        color: 'var(--text-primary)',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-sans)',
        lineHeight: 'var(--leading)',
      },
      '.cm-content': { caretColor: 'var(--text-primary)', padding: '8px 0' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text-primary)' },
      '&.cm-focused': { outline: 'none' },
      '.cm-activeLine': { backgroundColor: 'var(--bg-active)' },
    }),
    ...registered,
  ]
}
