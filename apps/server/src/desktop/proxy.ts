import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect as netConnect } from "node:net";
import type { Duplex } from "node:stream";
import { readSessions } from "./session.js";
import { parseDesktopView, VIEW_BIND_HOST, viewAuthorized, type DesktopViewTarget } from "./view.js";

export async function proxyDesktopHttp(req: IncomingMessage, res: ServerResponse, dataDir: string): Promise<void> {
  const target = parseDesktopView(req.url);
  if (target === null || (req.method !== "GET" && req.method !== "HEAD")) {
    sendJson(res, 404, "not_found", "no desktop view");
    return;
  }
  const session = await sessionFor(dataDir, target);
  if (session === null) {
    sendJson(res, 404, "not_found", "no desktop view");
    return;
  }
  const upstream = httpRequest(
    {
      hostname: VIEW_BIND_HOST,
      port: session.viewPort,
      path: target.rest,
      method: req.method,
      headers: { host: `${VIEW_BIND_HOST}:${String(session.viewPort)}` },
    },
    (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) sendJson(res, 502, "unavailable", "the desktop view is not reachable");
    else res.end();
  });
  upstream.end();
}

export function proxyDesktopUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  dataDir: string,
): boolean {
  const target = parseDesktopView(request.url);
  if (target === null) return false;
  void proxyUpgrade(request, socket, head, dataDir, target);
  return true;
}

async function proxyUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  dataDir: string,
  target: DesktopViewTarget,
): Promise<void> {
  const session = await sessionFor(dataDir, target);
  if (session === null) {
    socket.destroy();
    return;
  }
  const upstream = netConnect({ host: VIEW_BIND_HOST, port: session.viewPort }, () => {
    const lines = [
      `GET ${target.rest} HTTP/1.1`,
      `Host: ${VIEW_BIND_HOST}:${String(session.viewPort)}`,
      "Connection: Upgrade",
      "Upgrade: websocket",
    ];
    const key = request.headers["sec-websocket-key"];
    if (typeof key === "string") lines.push(`Sec-WebSocket-Key: ${key}`);
    const version = request.headers["sec-websocket-version"];
    if (typeof version === "string") lines.push(`Sec-WebSocket-Version: ${version}`);
    const protocol = request.headers["sec-websocket-protocol"];
    if (typeof protocol === "string") lines.push(`Sec-WebSocket-Protocol: ${protocol}`);
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => {
    socket.destroy();
  });
  socket.on("error", () => {
    upstream.destroy();
  });
}

async function sessionFor(dataDir: string, target: DesktopViewTarget) {
  const sessions = await readSessions(dataDir);
  const session = sessions.find((item) => item.bot === target.bot);
  if (session === undefined || !viewAuthorized(session, target.token)) return null;
  return session;
}

function sendJson(res: ServerResponse, status: number, code: string, message: string): void {
  const payload = JSON.stringify({ ok: false, error: { code, message } });
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}
