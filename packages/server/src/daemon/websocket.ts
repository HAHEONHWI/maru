import type { Server as HttpServer } from "node:http";
import { isPlainObject, parseJson, parseRequestFrame, type ErrorCode } from "@chaeyn/maru-protocol";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { Logger } from "./log.js";

/** One megabyte. A client frame is a small JSON object. */
const MAX_FRAME_BYTES = 1_000_000;

/**
 * Accept the client protocol's text frames on the loopback HTTP server.
 * A frame this build does not handle yet is answered with `unavailable`.
 * `hello`, resume, and the methods themselves are a later task.
 */
export function attachWebSocket(server: HttpServer, logger: Logger): WebSocketServer {
  const sockets = new WebSocketServer({
    server,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  sockets.on("error", (error: Error) => {
    logger.write("error", "websocket", { message: error.message });
  });
  sockets.on("connection", (socket) => {
    socket.on("error", (error: Error) => {
      logger.write("error", "websocket-client", { message: error.message });
    });
    socket.on("message", (data, isBinary) => {
      try {
        answer(socket, data, isBinary, logger);
      } catch (error) {
        const message = error instanceof Error ? error.message : "internal error";
        reply(socket, 0, "internal", clip(message));
      }
    });
  });
  return sockets;
}

function answer(socket: WebSocket, data: RawData, isBinary: boolean, logger: Logger): void {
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
  const request = parseRequestFrame(json.value);
  if (!request.ok) {
    const id = request.id ?? readId(json.value);
    reply(socket, id, request.code, clip(request.issues.map((issue) => issue.message).join("; ")));
    logger.write("info", "ws-reject", { code: request.code });
    return;
  }
  logger.write("info", "ws-reject", { code: "unavailable" });
  reply(socket, request.value.id, "unavailable", `${request.value.method} is not available yet`);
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
