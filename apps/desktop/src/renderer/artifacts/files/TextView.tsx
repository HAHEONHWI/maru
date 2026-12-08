import { useEffect, useRef } from 'react'
import { defaultKeymap } from '@codemirror/commands'
import { languages } from '@codemirror/language-data'
import {
  defaultHighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import { drawSelection, EditorView, keymap, lineNumbers } from '@codemirror/view'
import { editorPhrases } from '../extensions'

function languageFor(name: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, name)
}

export function TextView({
  text,
  name,
  wrap = false,
}: {
  text: string
  name: string
  wrap?: boolean
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const language = new Compartment()
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text,
        extensions: [
          editorPhrases(),
          EditorState.readOnly.of(true),
          lineNumbers(),
          drawSelection(),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          search({ top: true }),
          highlightSelectionMatches(),
          keymap.of([...searchKeymap, ...defaultKeymap]),
          language.of([]),
          ...(wrap ? [EditorView.lineWrapping] : []),
          EditorView.theme({
            '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--text-primary)' },
            '.cm-scroller': { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' },
            '.cm-gutters': {
              backgroundColor: 'transparent',
              color: 'var(--text-quaternary)',
              border: 'none',
            },
            '&.cm-focused': { outline: 'none' },
          }),
        ],
      }),
    })
    let cancelled = false
    const found = languageFor(name)
    if (found) {
      void found.load().then(
        (support) => {
          if (!cancelled) view.dispatch({ effects: language.reconfigure(support) })
        },
        () => undefined,
      )
    }
    return () => {
      cancelled = true
      view.destroy()
    }
  }, [text, name, wrap])

  return <div className="file-text" ref={hostRef} />
}
