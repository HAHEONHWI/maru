import type { IncomingMessage, ServerResponse } from "node:http";
import { PROTOCOL_VERSION } from "@chaeyn/maru-protocol";
import type { DaemonStatus } from "./status.js";

/**
 * `status` is only on the Unix socket. The loopback port serves `GET /healthz`
 * and, later, the client routes in spec 0027. It does not serve daemon status.
 */
export function handleHttp(
  snapshot: () => DaemonStatus,
  routes: { readonly status: boolean },
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    try {
      respond(req, res, snapshot, routes.status);
    } catch (error) {
      const message = error instanceof Error ? error.message : "internal error";
      sendJson(res, 500, { ok: false, error: { code: "internal", message } });
    }
  };
}

function respond(req: IncomingMessage, res: ServerResponse, snapshot: () => DaemonStatus, allowStatus: boolean): void {
  const pathname = pathnameOf(req.url);
  if (req.method !== "GET") {
    sendJson(res, 405, { ok: false, error: { code: "not_found", message: "only GET is served" } });
    return;
  }
  if (pathname === "/healthz") {
    sendJson(res, 200, { ok: true, protocol: PROTOCOL_VERSION });
    return;
  }
  if (allowStatus && pathname === "/status") {
    sendJson(res, 200, { ok: true, ...snapshot() });
    return;
  }
  const message = allowStatus ? "only GET /healthz and GET /status" : "only GET /healthz";
  sendJson(res, 404, { ok: false, error: { code: "not_found", message } });
}

function pathnameOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(url, "http://127.0.0.1").pathname;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-length", Buffer.byteLength(payload));
  res.end(payload);
}
