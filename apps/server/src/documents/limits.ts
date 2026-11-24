/** A push is at most 1 MB of decoded Yjs bytes (spec 0040 §3.4). */
export const PUSH_LIMIT_BYTES = 1_048_576;

/** A derived Markdown body is at most 2 MB of UTF-8 (spec 0040 §3.4). */
export const BODY_LIMIT_BYTES = 2 * 1024 * 1024;

/** A sync answer is at most 4 MB. The first document is always returned. */
export const SYNC_LIMIT_BYTES = 4_000_000;

/** Compact a document once it has this many `document_updates` rows. */
export const COMPACT_AT = 200;

/** Derive at most once per quiet second, and at latest 5 seconds into a burst. */
export const DERIVE_QUIET_MS = 1000;
export const DERIVE_MAX_WAIT_MS = 5000;

export const PUSH_LIMIT_REASON = "a push is at most 1 MB";
export const BODY_LIMIT_REASON = "a document body is at most 2 MB";
