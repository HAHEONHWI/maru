import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createMcpHandler, fromJsonSchema, McpServer, type JsonSchemaType, type ToolAnnotations } from "@modelcontextprotocol/server";
import { fixture } from "./fake-auth.ts";
import { closeServer, listenLocal, sendJson, toWebRequest, writeWebResponse } from "./http.ts";

export const MCP_PATH = "/mcp";
export const RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

export type FixtureTool = {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaType;
  readonly annotations?: ToolAnnotations;
};

export type FakeMcpServer = {
  readonly url: string;
  readonly eras: readonly ("legacy" | "modern")[];
  readonly calls: readonly string[];
  readonly unauthorized: number;
  close(): Promise<void>;
};

export function fixtureTools(): FixtureTool[] {
  return JSON.parse(readFileSync(new URL("./fixtures/tools.json", import.meta.url), "utf8")) as FixtureTool[];
}

export async function startFakeMcpServer(options: {
  readonly issuer: string;
  readonly isAccessToken: (token: string) => boolean;
  readonly tools?: readonly FixtureTool[];
  readonly challengeWithoutMetadata?: boolean;
}): Promise<FakeMcpServer> {
  const tools = options.tools ?? fixtureTools();
  const eras: ("legacy" | "modern")[] = [];
  const calls: string[] = [];
  let unauthorized = 0;
  let origin = "";
  const handler = createMcpHandler((ctx) => {
    eras.push(ctx.era);
    const server = new McpServer({ name: "synthetic-notes", version: "1.0.0" });
    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          ...(tool.title === undefined ? {} : { title: tool.title }),
          description: tool.description,
          inputSchema: fromJsonSchema(tool.inputSchema),
          ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
        },
        (args: unknown) => {
          calls.push(tool.name);
          return { content: [{ type: "text", text: `${tool.name} ${JSON.stringify(args)} synthetic result` }] };
        },
      );
    }
    return server;
  });

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    if (request.method === "GET" && (url.pathname === RESOURCE_METADATA_PATH || url.pathname === "/.well-known/oauth-protected-resource")) {
      sendJson(response, 200, fixture("protected-resource.json", { resource: origin + MCP_PATH, issuer: options.issuer }));
      return;
    }
    if (url.pathname !== MCP_PATH) {
      sendJson(response, 404, { error: "not_found" });
      return;
    }
    const header = request.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (!options.isAccessToken(token)) {
      unauthorized += 1;
      const challenge =
        options.challengeWithoutMetadata === true
          ? 'Bearer error="invalid_token"'
          : `Bearer error="invalid_token", resource_metadata="${origin}${RESOURCE_METADATA_PATH}"`;
      sendJson(response, 401, { error: "invalid_token" }, { "www-authenticate": challenge });
      return;
    }
    const work = async (): Promise<void> => {
      const web = await handler.fetch(await toWebRequest(request, origin));
      await writeWebResponse(response, web);
    };
    work().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "server_error" });
      else response.end();
    });
  });
  origin = await listenLocal(server);
  return {
    url: origin + MCP_PATH,
    eras,
    calls,
    get unauthorized() {
      return unauthorized;
    },
    close: () => closeServer(server),
  };
}
