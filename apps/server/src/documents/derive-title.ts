import { nfc } from "@chaeyn/maru-protocol";

/** The title column is the first line, stored as Unicode NFC. The Y.Text stays unchanged. */
export function deriveTitle(title: string): string {
  const split = /[\r\n]/.exec(title);
  const line = split === null ? title : title.slice(0, split.index);
  return nfc(line);
}
