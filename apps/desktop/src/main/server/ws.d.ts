declare module 'ws' {
  export type RawData = Buffer | ArrayBuffer | Buffer[]

  export class WebSocket {
    constructor(url: string, options?: { readonly headers?: Record<string, string> })
    readonly readyState: number
    send(data: string): void
    close(code?: number, reason?: string): void
    ping(): void
    terminate(): void
    on(event: 'message', listener: (data: RawData, isBinary: boolean) => void): void
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number, reason: Buffer) => void): void
    on(event: 'open' | 'ping' | 'pong', listener: () => void): void
    once(event: 'open', listener: () => void): void
  }

  export class WebSocketServer {
    constructor(options: { readonly server: import('node:http').Server })
    readonly clients: Set<WebSocket>
    on(
      event: 'connection',
      listener: (
        socket: WebSocket,
        request: { headers: Record<string, string | undefined> },
      ) => void,
    ): void
    close(callback?: (error?: Error) => void): void
  }
}
