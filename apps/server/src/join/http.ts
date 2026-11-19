import type { IncomingMessage, ServerResponse } from "node:http";
import { parseRequestFrame, PROTOCOL_VERSION, type MethodName } from "@chaeyn/maru-protocol";
import { pathnameOf, readJson, sendError, sendJson, type Listener } from "../daemon/http.js";
import type { DaemonStatus } from "../daemon/status.js";
import { NO_SECRETS } from "./secrets.js";

const SECRET_METHODS: ReadonlySet<MethodName> = new Set(["account.add", "connection.add", "connection.update"]);

const NOT_HERE = "this device is joined to a primary; run this on the primary";

export function handleJoinedHttp(
  snapshot: () => DaemonStatus,
  listener: Listener,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    respond(req, res, snapshot, listener).catch((error: unknown) => {
      sendError(res, 500, "internal", error instanceof Error ? error.message : "internal error");
    });
  };
}

async function respond(
  req: IncomingMessage,
  res: ServerResponse,
  snapshot: () => DaemonStatus,
  listener: Listener,
): Promise<void> {
  const route = `${req.method ?? ""} ${pathnameOf(req.url) ?? ""}`;
  if (route === "GET /healthz") {
    sendJson(res, 200, { ok: true, protocol: PROTOCOL_VERSION });
    return;
  }
  if (listener === "unix" && route === "GET /status") {
    sendJson(res, 200, { ok: true, ...snapshot() });
    return;
  }
  if (listener === "unix" && route === "POST /unlock") {
    req.resume();
    sendError(res, 403, "forbidden", NO_SECRETS);
    return;
  }
  if (listener === "unix" && route === "POST /rpc") {
    await rpc(req, res);
    return;
  }
  sendError(res, 404, "not_found", listener === "unix" ? "only GET /healthz, GET /status, POST /rpc" : "only GET /healthz");
}

async function rpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req, res);
  if (body === undefined) return;
  const request = parseRequestFrame(body);
  if (!request.ok) {
    const message = request.issues.map((issue) => issue.message).join("; ");
    sendJson(res, 200, { id: request.id ?? 0, ok: false, error: { code: request.code, message } });
    return;
  }
  const { id, method } = request.value;
  if (SECRET_METHODS.has(method)) {
    sendJson(res, 200, { id, ok: false, error: { code: "forbidden", message: NO_SECRETS } });
    return;
  }
  sendJson(res, 200, { id, ok: false, error: { code: "unavailable", message: NOT_HERE } });
}
