import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown, { type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { escapeArtifactText } from './artifactSource'

const PAGE_STYLE = `
:root { color-scheme: light dark; }
html { background-color: Canvas; }
body {
  margin: 0;
  padding: 32px 24px 48px;
  color: CanvasText;
  font: 16px/1.65 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  overflow-wrap: break-word;
}
main { max-width: 46rem; margin: 0 auto; }
.markdown > :first-child { margin-top: 0; }
.markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6 {
  margin: 1.6em 0 0.6em;
  line-height: 1.25;
  font-weight: 600;
}
.markdown h1 { font-size: 1.8em; }
.markdown h2 { font-size: 1.45em; }
.markdown h3 { font-size: 1.2em; }
.markdown h4, .markdown h5, .markdown h6 { font-size: 1em; }
.markdown p, .markdown ul, .markdown ol, .markdown blockquote, .markdown pre, .markdown table {
  margin: 0 0 1em;
}
.markdown ul, .markdown ol { padding-left: 1.5em; }
.markdown li + li { margin-top: 0.25em; }
.markdown blockquote {
  padding: 0 1em;
  border-left: 3px solid color-mix(in srgb, CanvasText 25%, transparent);
  color: color-mix(in srgb, CanvasText 75%, transparent);
}
.markdown code, .markdown pre {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.9em;
}
.markdown code {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  background: color-mix(in srgb, CanvasText 8%, transparent);
}
.markdown pre {
  padding: 12px 14px;
  border-radius: 6px;
  background: color-mix(in srgb, CanvasText 8%, transparent);
  overflow-x: auto;
}
.markdown pre code { padding: 0; background: none; }
.markdown table { border-collapse: collapse; display: block; overflow-x: auto; }
.markdown th, .markdown td {
  padding: 6px 12px;
  border: 1px solid color-mix(in srgb, CanvasText 22%, transparent);
  text-align: left;
}
.markdown th { background: color-mix(in srgb, CanvasText 6%, transparent); }
.markdown img { max-width: 100%; height: auto; }
.markdown hr { border: 0; border-top: 1px solid color-mix(in srgb, CanvasText 22%, transparent); }
.markdown a { color: LinkText; }
.drawing { margin: 0; display: flex; justify-content: center; }
.drawing img { max-width: 100%; height: auto; }
.load-error {
  display: grid;
  justify-items: center;
  gap: 16px;
  padding-top: 12vh;
  text-align: center;
}
.load-error p { margin: 0; max-width: 28rem; }
.load-error button {
  font: inherit;
  font-size: 0.95em;
  padding: 8px 16px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, CanvasText 25%, transparent);
  background: color-mix(in srgb, CanvasText 8%, transparent);
  color: CanvasText;
  cursor: pointer;
}
`

function page(body: string): string {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${PAGE_STYLE}</style>`,
    '</head>',
    `<body><main>${body}</main></body>`,
    '</html>',
  ].join('\n')
}

/** Only `~~text~~` strikes through: a single `~` is a range ("3~5"), not markup. */
const remarkPlugins: Options['remarkPlugins'] = [[remarkGfm, { singleTilde: false }]]

/** Raw HTML in the file is escaped, never rendered: no `rehype-raw` here, on purpose. */
export function markdownPage(bytes: Uint8Array): string {
  const html = renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins }, new TextDecoder('utf-8').decode(bytes)),
  )
  return page(`<article class="markdown">${html}</article>`)
}

const LOAD_ERROR = 'This page could not be loaded.'

/** A failed load: the reason as text, and Retry, which reloads this page. Nothing in the reason is markup. */
export function artifactLoadErrorPage(reason: string): string {
  const text = reason.trim() || LOAD_ERROR
  return page(
    `<section class="load-error"><p>${escapeArtifactText(text)}</p><button type="button" onclick="location.reload()">Retry</button></section>`,
  )
}

/** The bytes travel as a `data:` URL in an `<img>`, so a script inside the file is never markup. */
export function svgPage(bytes: Uint8Array): string {
  const src = `data:image/svg+xml;base64,${Buffer.from(bytes).toString('base64')}`
  return page(`<figure class="drawing"><img src="${src}" alt="Drawing"></figure>`)
}
