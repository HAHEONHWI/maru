import { NOTE_LINK_PREFIX } from '../assistant/noteLink'

const WIKI_LINK = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g

export function previewMarkdown(body: string): string {
  return body.replace(WIKI_LINK, (_match, target: string, label?: string) => {
    const text = (label ?? target).trim().replace(/[[\]]/g, '')
    return `[${text}](${NOTE_LINK_PREFIX}${encodeURIComponent(target.trim())})`
  })
}
