import type { IncomingMessage, ServerResponse } from "node:http";
import { pairRequest, parse, parseJson, parseRequestFrame, PROTOCOL_VERSION, type ErrorCode } from "@chaeyn/maru-protocol";
import { pairDevice, parsePublicKey } from "../devices/devices.js";
import { dispatch, type Services } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";
import type { DaemonStatus } from "./status.js";

/** A pairing request or a CLI call is a small JSON object. */
const MAX_BODY_BYTES = 1_000_000;

/** Which listener a handler serves. Each route belongs to one of them. */
export type Listener = "tcp" | "unix";

/**
 * The loopback port serves `GET /healthz` and `POST /pair`. The Unix socket
 * serves `GET /healthz`, `GET /status`, and `POST /rpc`, which answers one
 * protocol request frame for the `maru` CLI; file permissions are its
 * authentication.
 */
export function handleHttp(
  snapshot: () => DaemonStatus,
  services: Services,
  listener: Listener,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    respond(req, res, snapshot, services, listener).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "internal error";
      sendError(res, 500, "internal", message);
    });
  };
}

async function respond(
  req: IncomingMessage,
  res: ServerResponse,
  snapshot: () => DaemonStatus,
  services: Services,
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
  if (listener === "unix" && route === "POST /rpc") {
    await rpc(req, res, services);
    return;
  }
  if (listener === "tcp" && route === "POST /pair") {
    await pair(req, res, services);
    return;
  }
  const routes = listener === "unix" ? "GET /healthz, GET /status, POST /rpc" : "GET /healthz, POST /pair";
  sendError(res, 404, "not_found", `only ${routes}`);
}

async function rpc(req: IncomingMessage, res: ServerResponse, services: Services): Promise<void> {
  const body = await readJson(req, res);
  if (body === undefined) return;
  const request = parseRequestFrame(body);
  if (!request.ok) {
    const message = request.issues.map((issue) => issue.message).join("; ");
    sendJson(res, 200, { id: request.id ?? 0, ok: false, error: { code: request.code, message: clip(message) } });
    return;
  }
  sendJson(res, 200, dispatch(services, { kind: "local" }, request.value));
  services.hub.flush();
}

async function pair(req: IncomingMessage, res: ServerResponse, services: Services): Promise<void> {
  const body = await readJson(req, res);
  if (body === undefined) return;
  const request = parse(pairRequest, body);
  if (!request.ok) {
    sendError(res, 400, "invalid_params", request.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
    return;
  }
  try {
    parsePublicKey(request.value.publicKey);
    const pending = services.pairing.redeem(request.value.code);
    if (pending === null) {
      sendError(res, 401, "unauthorized", "the pairing code is unknown, used, or expired");
      return;
    }
    const device = pairDevice(services.db, pending, request.value.publicKey, services.now().toISOString());
    sendJson(res, 200, { device });
    services.hub.flush();
  } catch (error) {
    if (!(error instanceof MethodError)) throw error;
    sendError(res, error.code === "conflict" ? 409 : 400, error.code, error.message);
  }
}

/** The parsed body, or undefined after answering a bad one. */
async function readJson(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      sendError(res, 413, "bad_frame", "body is too large");
      req.destroy();
      return undefined;
    }
    chunks.push(buffer);
  }
  const json = parseJson(Buffer.concat(chunks).toString("utf8"));
  if (!json.ok) {
    sendError(res, 400, "bad_frame", "body is not JSON");
    return undefined;
  }
  return json.value;
}

function pathnameOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(url, "http://127.0.0.1").pathname;
  } catch {
    return null;
  }
}

function sendError(res: ServerResponse, status: number, code: ErrorCode, message: string): void {
  sendJson(res, status, { ok: false, error: { code, message: clip(message) } });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-length", Buffer.byteLength(payload));
  res.end(payload);
}

function clip(message: string): string {
  return message.length > 2000 ? message.slice(0, 2000) : message;
}
