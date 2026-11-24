import { StateEffect, StateField } from '@codemirror/state'
import type { LinkTarget } from '../../../shared/document-links'

export const setLinkTargets = StateEffect.define<readonly LinkTarget[]>()

export const linkTargetsField = StateField.define<readonly LinkTarget[]>({
  create: () => [],
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setLinkTargets)) return effect.value
    }
    return value
  },
})

export function sameLinkTargets(
  left: readonly LinkTarget[],
  right: readonly LinkTarget[],
): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    const before = left[index]
    const after = right[index]
    if (
      !before ||
      !after ||
      before.id !== after.id ||
      before.title !== after.title ||
      before.aliases.length !== after.aliases.length
    ) {
      return false
    }
    for (let alias = 0; alias < before.aliases.length; alias += 1) {
      if (before.aliases[alias] !== after.aliases[alias]) return false
    }
  }
  return true
}
