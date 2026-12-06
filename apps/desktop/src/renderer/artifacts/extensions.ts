import { defaultKeymap, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search } from '@codemirror/search'
import { GFM } from '@lezer/markdown'
import { EditorState, type Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, keymap } from '@codemirror/view'
import { frontMatterMarkdown } from './preview/frontMatter'
import { mathMarkdown } from './preview/math'
import { t } from '../i18n'

const registered: Extension[] = []

export function registerDocumentEditorExtension(extension: Extension): () => void {
  registered.push(extension)
  return () => {
    const index = registered.lastIndexOf(extension)
    if (index >= 0) registered.splice(index, 1)
  }
}

export function editorPhrases(): Extension {
  return EditorState.phrases.of({
    Find: t('artifacts.find.find'),
    Replace: t('artifacts.find.replace'),
    next: t('artifacts.find.next'),
    previous: t('artifacts.find.previous'),
    all: t('artifacts.find.all'),
    'match case': t('artifacts.find.matchCase'),
    regexp: t('artifacts.find.regexp'),
    'by word': t('artifacts.find.byWord'),
    replace: t('artifacts.find.replaceOne'),
    'replace all': t('artifacts.find.replaceAll'),
    close: t('common.close'),
    'current match': t('artifacts.find.currentMatch'),
    'on line': t('artifacts.find.onLine'),
    'Go to line': t('artifacts.find.goToLine'),
    go: t('artifacts.find.go'),
  })
}

export function documentEditorExtensions(): Extension[] {
  return [
    editorPhrases(),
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
