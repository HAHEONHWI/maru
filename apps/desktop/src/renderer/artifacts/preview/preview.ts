import type { Extension } from '@codemirror/state'
import { blockDecorations, inlineDecorations, lineDecorations } from './decorate'
import { richPreview } from './rich'
import { detailsOpen } from './widgets'
import './preview.css'

export function documentPreview(): Extension {
  return [detailsOpen, blockDecorations, inlineDecorations, lineDecorations, richPreview()]
}
