const API_BASE = (process.env.FIGMA_API_BASE ?? "https://api.figma.com").replace(/\/+$/, "");
const TOKEN = process.env.FIGMA_TOKEN ?? "";

function redact(text) {
  let out = String(text);
  if (TOKEN.length >= 4) out = out.split(TOKEN).join("[redacted]");
  return out;
}

function fail(message) {
  throw new Error(redact(message));
}

function stringArg(args, name, optional = false) {
  const value = args?.[name];
  if (value === undefined || value === null) {
    if (optional) return undefined;
    fail(`the argument ${name} is required`);
  }
  if (typeof value !== "string" || value.trim().length === 0) fail(`the argument ${name} must be a string`);
  return value;
}

function idList(value, name) {
  const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const ids = items.filter((item) => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  if (ids.length === 0) fail(`the argument ${name} needs at least one node id`);
  return ids;
}

async function api(path, init = {}) {
  if (TOKEN.length === 0) fail("this connector needs a Figma token");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "x-figma-token": TOKEN,
      accept: "application/json",
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    fail(`the Figma API answered ${response.status}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
  }
  return body;
}

const tools = [
  {
    name: "figma_get_file",
    description: "Read a Figma file's document tree, name, and last modified time.",
    inputSchema: {
      type: "object",
      properties: {
        file_key: { type: "string", description: "The file key from the Figma URL" },
        depth: { type: "integer", minimum: 1, maximum: 10 },
      },
      required: ["file_key"],
    },
    handler: async (args) => {
      const key = stringArg(args, "file_key");
      const depth = args?.depth;
      const query = typeof depth === "number" && Number.isInteger(depth) ? `?depth=${depth}` : "";
      return api(`/v1/files/${encodeURIComponent(key)}${query}`);
    },
  },
  {
    name: "figma_get_file_nodes",
    description: "Read one or more nodes (frames, components, text) by id.",
    inputSchema: {
      type: "object",
      properties: {
        file_key: { type: "string" },
        node_ids: { type: "array", items: { type: "string" }, description: "Node ids such as 12:34" },
      },
      required: ["file_key", "node_ids"],
    },
    handler: async (args) => {
      const key = stringArg(args, "file_key");
      const ids = idList(args?.node_ids, "node_ids");
      return api(`/v1/files/${encodeURIComponent(key)}/nodes?ids=${encodeURIComponent(ids.join(","))}`);
    },
  },
  {
    name: "figma_get_image",
    description: "Render nodes to image URLs. Images expire, so fetch one when the user asks.",
    inputSchema: {
      type: "object",
      properties: {
        file_key: { type: "string" },
        node_ids: { type: "array", items: { type: "string" } },
        format: { type: "string", description: "png, jpg, svg, or pdf" },
        scale: { type: "number", description: "1 to 4" },
      },
      required: ["file_key", "node_ids"],
    },
    handler: async (args) => {
      const key = stringArg(args, "file_key");
      const ids = idList(args?.node_ids, "node_ids");
      const format = stringArg(args, "format", true) ?? "png";
      if (!["png", "jpg", "svg", "pdf"].includes(format)) fail("a format must be png, jpg, svg, or pdf");
      const scale = typeof args?.scale === "number" && args.scale > 0 && args.scale <= 4 ? args.scale : 2;
      const params = new URLSearchParams({ ids: ids.join(","), format, scale: String(scale) });
      return api(`/v1/images/${encodeURIComponent(key)}?${params.toString()}`);
    },
  },
  {
    name: "figma_list_comments",
    description: "List the comments on a file, with their authors and node anchors.",
    inputSchema: {
      type: "object",
      properties: { file_key: { type: "string" } },
      required: ["file_key"],
    },
    handler: async (args) => {
      const key = stringArg(args, "file_key");
      return api(`/v1/files/${encodeURIComponent(key)}/comments`);
    },
  },
  {
    name: "figma_post_comment",
    description: "Post a comment on a file or a node. Everyone who follows the file is notified.",
    inputSchema: {
      type: "object",
      properties: {
        file_key: { type: "string" },
        message: { type: "string" },
        node_id: { type: "string", description: "Anchor the comment to this node" },
      },
      required: ["file_key", "message"],
    },
    handler: async (args) => {
      const key = stringArg(args, "file_key");
      const message = stringArg(args, "message");
      const node = stringArg(args, "node_id", true);
      const body = {
        message,
        ...(node === undefined ? {} : { client_meta: { node_id: node, node_offset: { x: 0, y: 0 } } }),
      };
      return api(`/v1/files/${encodeURIComponent(key)}/comments`, { method: "POST", body: JSON.stringify(body) });
    },
  },
];

const definitions = tools.map(({ handler, ...tool }) => tool);
const handlers = new Map(tools.map((tool) => [tool.name, tool.handler]));

function reply(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handle(message) {
  const { id, method, params } = message;
  if (method === "initialize") {
    reply({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "figma", version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    reply({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    reply({ jsonrpc: "2.0", id, result: { tools: definitions } });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const handler = handlers.get(name);
    if (handler === undefined) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `no tool ${name}` }], isError: true } });
      return;
    }
    const args = params?.arguments ?? {};
    if (typeof args !== "object" || Array.isArray(args)) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "the arguments must be an object" }], isError: true } });
      return;
    }
    try {
      const result = await handler(args);
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } });
    } catch (error) {
      reply({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: redact(error instanceof Error ? error.message : "the call failed") }], isError: true },
      });
    }
    return;
  }
  reply({ jsonrpc: "2.0", id, error: { code: -32601, message: `no method ${method}` } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line.length > 0) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        message = null;
      }
      if (message !== null && message.id !== undefined && message.id !== null) {
        void handle(message).catch((error) => {
          reply({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32603, message: redact(error instanceof Error ? error.message : "the call failed") },
          });
        });
      }
    }
    index = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  process.exit(0);
});
