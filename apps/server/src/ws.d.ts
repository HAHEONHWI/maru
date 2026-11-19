declare module "ws" {
  import type { Server as HttpServer } from "node:http";

  export type RawData = Buffer | ArrayBuffer | Buffer[];

  export class WebSocket {
    static readonly CONNECTING: 0;
    static readonly OPEN: 1;
    static readonly CLOSING: 2;
    static readonly CLOSED: 3;
    constructor(url: string, options?: { readonly perMessageDeflate?: boolean; readonly handshakeTimeout?: number });
    readonly readyState: number;
    send(data: string): void;
    close(code?: number, reason?: string): void;
    ping(): void;
    terminate(): void;
    on(event: "message", listener: (data: RawData, isBinary: boolean) => void): void;
    on(event: "error", listener: (error: Error) => void): void;
    on(event: "close", listener: (code: number, reason: Buffer) => void): void;
    on(event: "open" | "ping" | "pong", listener: () => void): void;
    once(event: "open", listener: () => void): void;
    once(event: "error", listener: (error: Error) => void): void;
    once(event: "close", listener: (code: number, reason: Buffer) => void): void;
  }

  export class WebSocketServer {
    constructor(options: { readonly server: HttpServer; readonly maxPayload: number; readonly perMessageDeflate: boolean });
    readonly clients: Set<WebSocket>;
    on(event: "connection", listener: (socket: WebSocket) => void): void;
    on(event: "error", listener: (error: Error) => void): void;
    on(event: "close", listener: () => void): void;
    close(callback?: (error?: Error) => void): void;
  }
}
