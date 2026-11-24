import { nfc } from "./unicode.js";

export const MEDIA_URL_TTL_SECONDS = 600;

export const MEDIA_DEVICE_HEADER = "x-maru-device";
export const MEDIA_EXPIRES_HEADER = "x-maru-expires";
export const MEDIA_SIGNATURE_HEADER = "x-maru-signature";
export const MEDIA_NAME_HEADER = "x-maru-name";

export function encodeMediaName(name: string): string {
  return encodeURIComponent(name);
}

export function decodeMediaName(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return value;
  }
}

/**
 * `inline` Content-Disposition for a stored file. A header value cannot carry a non-ASCII
 * character, so a UTF-8 name is sent as RFC 5987 `filename*` with an ASCII `filename` fallback.
 * An ASCII name, including one with spaces, stays a quoted `filename` only.
 */
export function contentDispositionInline(name: string): string {
  const stored = nfc(name);
  const fallback = asciiDispositionName(stored);
  if (fallback === stored) return `inline; filename="${stored}"`;
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(stored)}`;
}

/** The file name a Content-Disposition header names. `filename*` wins over `filename`. */
export function fileNameFromContentDisposition(header: string | null | undefined): string {
  if (!header) return "";
  const star = /filename\*\s*=\s*UTF-8''([^;\s]*)/i.exec(header);
  if (star?.[1]) return nfc(decodeMediaName(star[1]));
  return nfc(/filename\s*=\s*"([^"]*)"/.exec(header)?.[1] ?? "");
}

function asciiDispositionName(name: string): string {
  let out = "";
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || code > 0x7e || char === '"' || char === "\\" ? "_" : char;
  }
  return out;
}

export const MEDIA_QUERY_DEVICE = "device";
export const MEDIA_QUERY_EXPIRES = "expires";
export const MEDIA_QUERY_SIGNATURE = "signature";

/**
 * The text a device signs for `PUT /media` and `GET /media/<id>`, as UTF-8.
 * `pathname` has no query string. `expires` is unix seconds.
 * The prefix keeps a signature made for a media URL from being valid as `hello`.
 */
export function mediaSignedText(input: {
  method: "GET" | "PUT";
  pathname: string;
  expires: number;
  device: string;
}): string {
  return `maru-media-v1:${input.method}:${input.pathname}:${String(input.expires)}:${input.device}`;
}
