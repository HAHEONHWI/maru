import { nfc } from '../../shared/nfc'

export function titleFieldText(value: string): string {
  return nfc(value.replace(/[\r\n]/g, ''))
}
