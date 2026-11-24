/** Unicode NFC. A macOS file name is often NFD, and Korean NFD draws as separated jamo. */
export function nfc(value: string): string {
  return value.normalize('NFC')
}
