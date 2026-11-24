import type { Readable, Writable } from "node:stream";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { socketDocumentsSession } from "./session.js";
import { documentsMcpServer } from "./tools.js";

/**
 * `maru mcp`: an stdio MCP server that calls the daemon over its Unix socket.
 * File permissions are the authentication. The promise settles when stdin closes.
 */
export function serveDocumentsMcp(options: {
  readonly socketPath: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly stdin?: Readable;
  readonly stdout?: Writable;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const transport = options.stdin === undefined && options.stdout === undefined
    ? new StdioServerTransport()
    : new StdioServerTransport(options.stdin, options.stdout);
  const session = socketDocumentsSession(options.socketPath, options.env);
  const handle = serveStdio(() => documentsMcpServer(session), { transport });
  const done = new Promise<void>((resolve) => {
    const prior = transport.onclose;
    transport.onclose = () => {
      prior?.();
      resolve();
    };
  });
  const onAbort = (): void => {
    void handle.close();
  };
  if (options.signal?.aborted === true) onAbort();
  else options.signal?.addEventListener("abort", onAbort, { once: true });
  return done.finally(() => {
    options.signal?.removeEventListener("abort", onAbort);
  });
}
