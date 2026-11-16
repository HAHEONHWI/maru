/** Electron `<webview>` tag typings for the renderer JSX. */

import type { DetailedHTMLProps, HTMLAttributes } from 'react'

type WebviewProps = DetailedHTMLProps<
  HTMLAttributes<HTMLElement> & {
    src?: string
    partition?: string
    allowpopups?: boolean | string
    webpreferences?: string
    useragent?: string
  },
  HTMLElement
>

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      webview: WebviewProps
    }
  }
}

export {}
