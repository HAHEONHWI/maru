import { nfc } from '../../shared/nfc'

/** The title field stores Unicode NFC and one line (spec 0040). */
export function titleFieldText(value: string): string {
  return nfc(value.replace(/[\r\n]/g, ''))
}
