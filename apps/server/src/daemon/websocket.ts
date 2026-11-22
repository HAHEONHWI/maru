import type { Server as HttpServer } from "node:http";
import { isDeviceFrame, isPlainObject, parseJson, parseRequestFrame, type ErrorCode } from "@chaeyn/maru-protocol";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { Services } from "../protocol/dispatch.js";
import { Session } from "../protocol/session.js";
import { isTerminalPath, type TerminalHandler } from "../terminal/attach.js";
import type { Logger } from "./log.js";

/** One megabyte. A client frame is a small JSON object. */
const MAX_FRAME_BYTES = 1_000_000;

/** Spec §2.10: keeps the tunnel from closing an idle connection. */
export const PING_INTERVAL_MS = 25_000;

/** Close code 1001. The daemon is stopping; the client reconnects. */
export const CLOSE_GOING_AWAY = 1001;

/**
 * How long shutdown waits for a client to finish the close handshake.
 * `ws` would otherwise keep the socket for 30 seconds, which is longer
 * than the process deadline in `serve`.
 */
const CLOSE_HANDSHAKE_MS = 1_000;

/** The loopback WebSocket server. `close` is what `maru serve` runs on stop. */
export interface WebSocketHub {
  /**
   * Stop the ping timer and close every connection with
   * {@link CLOSE_GOING_AWAY}. A client that does not answer is destroyed
   * so the HTTP server can finish closing.
   */
  close(): Promise<void>;
}

/**
 * Accept the client protocol's text frames on the loopback HTTP server.
 * Each connection is a {@link Session}. A ping goes out every
 * `pingIntervalMs`; a connection that did not answer the last one is closed.
 *
 * `WebSocketServer.close()` on an external HTTP server does not close
 * clients, and it does not emit `close` until they leave. {@link WebSocketHub.close}
 * closes them first, or a connected desktop holds the daemon open.
 */
export function attachWebSocket(
  server: HttpServer,
  logger: Logger,
  services: Services,
  terminals: TerminalHandler,
  pingIntervalMs: number = PING_INTERVAL_MS,
): WebSocketHub {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  server.on("upgrade", (request, socket, head) => {
    if (isTerminalPath(request.url)) {
      terminals.handle(request, socket, head);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (upgraded) => {
      sockets.emit("connection", upgraded, request);
    });
  });
  const unanswered = new WeakSet<WebSocket>();
  const pinger = setInterval(() => {
    for (const socket of sockets.clients) {
      if (unanswered.has(socket)) {
        socket.terminate();
        continue;
      }
      unanswered.add(socket);
      socket.ping();
    }
  }, pingIntervalMs);
  pinger.unref();
  sockets.on("close", () => {
    clearInterval(pinger);
  });
  sockets.on("error", (error: Error) => {
    logger.write("error", "websocket", { message: error.message });
  });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    if (closing !== undefined) return closing;
    clearInterval(pinger);
    for (const socket of [...sockets.clients]) {
      socket.close(CLOSE_GOING_AWAY, "going away");
    }
    const protocolClosed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        for (const socket of [...sockets.clients]) socket.terminate();
      }, CLOSE_HANDSHAKE_MS);
      sockets.close((error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
    });
    closing = Promise.all([terminals.close(), protocolClosed]).then(() => undefined);
    return closing;
  };
  sockets.on("connection", (socket) => {
    socket.on("pong", () => {
      unanswered.delete(socket);
    });
    socket.on("error", (error: Error) => {
      logger.write("error", "websocket-client", { message: error.message });
    });
    const session = new Session(services, {
      send: (text) => {
        socket.send(text);
      },
      close: (code, reason) => {
        socket.close(code, reason);
      },
    });
    socket.on("close", () => {
      session.closed();
    });
    socket.on("message", (data, isBinary) => {
      try {
        answer(socket, session, data, isBinary, logger);
      } catch (error) {
        const message = error instanceof Error ? error.message : "internal error";
        reply(socket, 0, "internal", clip(message));
      }
    });
  });
  return { close };
}

function answer(socket: WebSocket, session: Session, data: RawData, isBinary: boolean, logger: Logger): void {
  if (isBinary) {
    reply(socket, 0, "bad_frame", "frames are JSON text");
    return;
  }
  const text = frameText(data);
  if (text === null) {
    reply(socket, 0, "bad_frame", "frames are JSON text");
    return;
  }
  if (Buffer.byteLength(text) > MAX_FRAME_BYTES) {
    reply(socket, 0, "bad_frame", "frame is too large");
    return;
  }
  const json = parseJson(text);
  if (!json.ok) {
    reply(socket, 0, "bad_frame", clip(json.issues.map((issue) => issue.message).join("; ")));
    return;
  }
  if (isDeviceFrame(json.value)) {
    session.deviceFrame(json.value);
    return;
  }
  const request = parseRequestFrame(json.value);
  if (!request.ok) {
    const id = request.id ?? readId(json.value);
    reply(socket, id, request.code, clip(request.issues.map((issue) => issue.message).join("; ")));
    logger.write("info", "ws-reject", { code: request.code });
    return;
  }
  session.receive(request.value);
}

function reply(socket: WebSocket, id: number, code: ErrorCode, message: string): void {
  socket.send(JSON.stringify({ id, ok: false, error: { code, message } }));
}

function frameText(data: RawData): string | null {
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return null;
}

function readId(value: unknown): number {
  if (!isPlainObject(value)) return 0;
  const id = value.id;
  if (typeof id === "number" && Number.isSafeInteger(id) && id >= 0) return id;
  return 0;
}

function clip(message: string): string {
  return message.length > 2000 ? message.slice(0, 2000) : message;
}
