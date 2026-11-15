import {
  buildCloudflareAccessHeaders,
  type CloudflareAccessCredentials,
} from "@openclaw/gateway-client";

export type { CloudflareAccessCredentials };

/** Pause detail when Cloudflare Access rejects the WebSocket upgrade. */
export const EDGE_ACCESS_REJECTED = "EDGE_ACCESS_REJECTED";

const LOOPBACK_HOSTS = new Set(["localhost", "[::1]", "::1"]);

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || /^127(\.\d{1,3}){3}$/.test(hostname);
}

/**
 * Headers for a Gateway WebSocket upgrade behind Cloudflare Access.
 * Only returns them for `wss://` non-loopback URLs when both credentials are set.
 */
export function resolveCloudflareAccessHeaders(
  url: string,
  credentials: CloudflareAccessCredentials | undefined,
): Record<string, string> | undefined {
  if (!credentials) return undefined;
  const clientId = credentials.clientId.trim();
  const clientSecret = credentials.clientSecret.trim();
  if (clientId === "" || clientSecret === "") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "wss:") return undefined;
  if (isLoopbackHostname(parsed.hostname)) return undefined;
  return buildCloudflareAccessHeaders({ clientId, clientSecret });
}

/** True when the Gateway client reports Access rejected the upgrade (302 to Access, 401, or 403). */
export function isCloudflareAccessRejected(error: unknown): boolean {
  const details = (error as { details?: Record<string, unknown> } | null)?.details;
  if (!details || details.reason !== "websocket-upgrade-rejected") return false;
  const status = details.httpStatus;
  if (status === 401 || status === 403) return true;
  if (status === 302 || status === 301 || status === 307 || status === 308) {
    const location = typeof details.location === "string" ? details.location : "";
    return /(^|[/.])cloudflareaccess\.com([/:?]|$)/i.test(location);
  }
  return false;
}
