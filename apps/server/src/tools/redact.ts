/** Same line check as packages/maru-jobs looksLikeSecret. Worker output in skills/maru-jobs/scripts/launch.mjs replaces a matching line with [redacted]. */
function looksLikeSecret(text: string): boolean {
  if (/Bearer\s+[A-Za-z0-9._-]+/i.test(text)) return true;
  if (/ghp_[A-Za-z0-9]{20,}/.test(text)) return true;
  if (/github_pat_[A-Za-z0-9_]{20,}/.test(text)) return true;
  if (/xox[baprs]-[A-Za-z0-9-]{10,}/i.test(text)) return true;
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) return true;
  if (/(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/i.test(text)) return true;
  return false;
}

/** Replace each credential-looking line. Neighboring lines stay. */
export function redactStoredText(text: string): string {
  return text
    .split("\n")
    .map((line) => (looksLikeSecret(line) ? "[redacted]" : line))
    .join("\n");
}
