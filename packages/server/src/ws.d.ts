declare module "ws" {
  import type { Server as HttpServer } from "node:http";

  export type RawData = Buffer | ArrayBuffer | Buffer[];

  export interface WebSocket {
    send(data: string): void;
    close(): void;
    on(event: "message", listener: (data: RawData, isBinary: boolean) => void): void;
    on(event: "error", listener: (error: Error) => void): void;
  }

  export class WebSocketServer {
    constructor(options: { readonly server: HttpServer; readonly maxPayload: number; readonly perMessageDeflate: boolean });
    on(event: "connection", listener: (socket: WebSocket) => void): void;
    on(event: "error", listener: (error: Error) => void): void;
    close(callback?: (error?: Error) => void): void;
  }
}
