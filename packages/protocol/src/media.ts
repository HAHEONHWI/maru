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
