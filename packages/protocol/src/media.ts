import { nfc } from "./unicode.js";

export const MEDIA_URL_TTL_SECONDS = 600;

export const ATTACHMENT_MAX_BYTES = 1024 * 1024 * 1024;
export const MESSAGE_ATTACHMENTS_MAX = 20;
export const MEDIA_PART_BYTES = 50 * 1024 * 1024;
export const MEDIA_DISK_RESERVE_BYTES = 2 * 1024 * 1024 * 1024;
export const MEDIA_UPLOADS_PATH = "/media/uploads";

export const MEDIA_DEVICE_HEADER = "x-maru-device";
export const MEDIA_EXPIRES_HEADER = "x-maru-expires";
export const MEDIA_SIGNATURE_HEADER = "x-maru-signature";
export const MEDIA_NAME_HEADER = "x-maru-name";
export const MEDIA_SIZE_HEADER = "x-maru-size";

export type MediaSignedMethod = "GET" | "PUT" | "DELETE";

export function mediaUploadPartPath(upload: string, part: number): string {
  return `${MEDIA_UPLOADS_PATH}/${upload}/${String(part)}`;
}

export function mediaUploadPath(upload: string): string {
  return `${MEDIA_UPLOADS_PATH}/${upload}`;
}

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

export function contentDispositionInline(name: string): string {
  const stored = nfc(name);
  const fallback = asciiDispositionName(stored);
  if (fallback === stored) return `inline; filename="${stored}"`;
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(stored)}`;
}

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

export function mediaSignedText(input: {
  method: MediaSignedMethod;
  pathname: string;
  expires: number;
  device: string;
}): string {
  return `maru-media-v1:${input.method}:${input.pathname}:${String(input.expires)}:${input.device}`;
}
