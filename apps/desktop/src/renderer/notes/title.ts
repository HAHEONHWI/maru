import { notePathFromRef } from '../../shared/artifact-ref'
import { noteTitle } from '../../shared/vault'
import { t } from '../i18n'

export function notesPaneTitle(ref: string | null): string {
  const path = notePathFromRef(ref)
  return path ? noteTitle(path) : t('notes.title')
}
