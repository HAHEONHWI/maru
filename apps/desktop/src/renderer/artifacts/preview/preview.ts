import type { Extension } from '@codemirror/state'
import { blockDecorations, inlineDecorations, lineDecorations } from './decorate'
import { richPreview } from './rich'
import { detailsOpen } from './widgets'
import './preview.css'

/** Live preview for the document editor. Marks stay in the text; only the draw changes. */
export function documentPreview(): Extension {
  return [detailsOpen, blockDecorations, inlineDecorations, lineDecorations, richPreview()]
}
