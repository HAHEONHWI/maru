import type { IncomingMessage, ServerResponse } from "node:http";
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import type { Services } from "../../protocol/dispatch.js";
import { authenticateMcpToken } from "./tokens.js";
import { httpDocumentsSession } from "./session.js";
import { documentsMcpServer } from "./tools.js";

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"]);

type FetchHandler = {
  fetch: (request: Request, options?: { authInfo?: AuthInfo }) => Promise<Response>;
};

const handlers = new WeakMap<Services, FetchHandler>();

/**
 * Streamable HTTP at `/mcp`. A browser Origin is refused before the token is
 * checked. Missing, wrong, and revoked tokens share one empty 401.
 */
export async function handleDocumentsMcp(req: IncomingMessage, res: ServerResponse, services: Services): Promise<void> {
  const origin = headerValue(req, "origin");
  if (origin !== null && origin.length > 0) {
    empty(req, res, 403);
    return;
  }
  const token = bearer(headerValue(req, "authorization"));
  const auth = token === null ? null : authenticateMcpToken(services.db, services.now().toISOString(), token);
  if (auth === null) {
    empty(req, res, 401);
    return;
  }
  const web = await toWebRequest(req);
  const response = await handlerFor(services).fetch(web, {
    authInfo: {
      token: auth.id,
      clientId: auth.id,
      scopes: [auth.scope],
      extra: { name: auth.name, scope: auth.scope },
    },
  });
  await writeWebResponse(res, response);
}

function handlerFor(services: Services): FetchHandler {
  const existing = handlers.get(services);
  if (existing !== undefined) return existing;
  const created = createMcpHandler((ctx) => {
    const extra = ctx.authInfo?.extra;
    const name = typeof extra?.name === "string" ? extra.name : "";
    const scope = extra?.scope === "write" ? "write" : "read";
    const session = httpDocumentsSession(services, { name: name.length > 0 ? name : "documents", scope: name.length > 0 ? scope : "read" });
    return documentsMcpServer(session);
  });
  handlers.set(services, created);
  return created;
}

function bearer(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer (.+)$/i.exec(header);
  const token = match?.[1];
  return token === undefined || token.length === 0 ? null : token;
}

function empty(req: IncomingMessage, res: ServerResponse, status: number): void {
  req.resume();
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader("cache-control", "no-store");
  res.setHeader("content-length", "0");
  res.end();
}

function headerValue(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name];
  if (value === undefined) return null;
  return Array.isArray(value) ? value[0] ?? "" : value;
}

async function toWebRequest(request: IncomingMessage): Promise<Request> {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP.has(key)) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  const method = request.method ?? "GET";
  if (method === "GET" || method === "HEAD") return new Request(url, { method, headers });
  const body = await readBody(request);
  return body.length === 0 ? new Request(url, { method, headers }) : new Request(url, { method, headers, body });
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resolve(Buffer.concat(chunks));
    });
    request.on("error", reject);
  });
}

async function writeWebResponse(response: ServerResponse, web: Response): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  web.headers.forEach((value, key) => {
    if (!HOP.has(key)) headers[key] = value;
  });
  response.writeHead(web.status, headers);
  if (web.body === null) {
    response.end();
    return;
  }
  const reader = web.body.getReader();
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    response.write(Buffer.from(chunk.value));
  }
  response.end();
}
