/**
 * Unicode NFC. A macOS file name is often NFD, and Korean NFD draws as separated jamo.
 * File names and titles are NFC before they are stored, compared, or shown (spec 0035).
 */
export function nfc(value: string): string {
  return value.normalize("NFC");
}
