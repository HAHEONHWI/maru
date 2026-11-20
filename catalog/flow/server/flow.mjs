const ENDPOINT = process.env.FLOW_MCP_URL ?? "";
const PROTOCOL = process.env.FLOW_MCP_PROTOCOL ?? "2025-06-18";

let session = null;
let ready = null;
let nextId = 1;

function redact(text) {
  let out = String(text);
  if (ENDPOINT.length >= 4) out = out.split(ENDPOINT).join("[redacted]");
  return out;
}

function endpointUrl() {
  if (ENDPOINT.length === 0) throw new Error("this connector needs the address of your flow MCP server");
  let parsed;
  try {
    parsed = new URL(ENDPOINT);
  } catch {
    throw new Error("the flow MCP address must be a URL");
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname.replaceAll("[", "").replaceAll("]", ""));
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    throw new Error("the flow MCP address must be https, or http on localhost");
  }
  return parsed.toString();
}

function envelope(message) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (session !== null) headers["mcp-session-id"] = session;
  if (PROTOCOL.length > 0) headers["mcp-protocol-version"] = PROTOCOL;
  return { method: "POST", headers, body: JSON.stringify(message) };
}

function pick(body, id) {
  if (body === null || typeof body !== "object") return null;
  if (Array.isArray(body)) {
    for (const item of body) {
      if (item !== null && typeof item === "object" && item.id === id) return item;
    }
    return null;
  }
  if (body.id === id) return body;
  if (body.error !== undefined || body.result !== undefined) return body;
  return null;
}

function parseStream(text, id) {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (payload.length === 0 || payload === "[DONE]") continue;
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      continue;
    }
    const found = pick(parsed, id);
    if (found !== null) return found;
  }
  return null;
}

async function post(message) {
  const response = await fetch(endpointUrl(), envelope(message));
  const text = await response.text();
  if (session === null) {
    const header = response.headers.get("mcp-session-id");
    if (header !== null && header.length > 0) session = header;
  }
  if (!response.ok) {
    throw new Error(`the flow server answered ${response.status}: ${clip(redact(text))}`);
  }
  const type = response.headers.get("content-type") ?? "";
  const found = type.includes("text/event-stream") ? parseStream(text, message.id) : pick(safeJson(text), message.id);
  if (found === null) throw new Error("the flow server answered nothing for this request");
  return found;
}

function safeJson(text) {
  if (text.trim().length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function clip(text) {
  return text.length <= 400 ? text : `${text.slice(0, 400)}...`;
}

async function handshake() {
  if (ready !== null) return ready;
  ready = (async () => {
    const id = nextId;
    nextId += 1;
    const answer = await post({
      jsonrpc: "2.0",
      id,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: "maru-flow-bridge", version: "1.0.0" },
      },
    });
    if (answer.error !== undefined) {
      const error = answer.error;
      throw new Error(redact(typeof error?.message === "string" ? error.message : "the flow server refused the connection"));
    }
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => undefined);
  })();
  try {
    await ready;
  } catch (error) {
    ready = null;
    session = null;
    throw error;
  }
}

async function forward(method, params) {
  await handshake();
  const id = nextId;
  nextId += 1;
  const answer = await post({ jsonrpc: "2.0", id, method, params });
  if (answer.error !== undefined) {
    const error = answer.error;
    const message = typeof error?.message === "string" ? error.message : "the flow server refused the request";
    throw new Error(redact(message));
  }
  return answer.result;
}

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
        serverInfo: { name: "flow", version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    reply({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    try {
      const result = await forward("tools/list", params ?? {});
      reply({ jsonrpc: "2.0", id, result: { tools: Array.isArray(result?.tools) ? result.tools : [] } });
    } catch (error) {
      reply({ jsonrpc: "2.0", id, error: { code: -32603, message: redact(error instanceof Error ? error.message : "the call failed") } });
    }
    return;
  }
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    if (name.length === 0) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "a tool name is required" }], isError: true } });
      return;
    }
    try {
      const result = await forward("tools/call", { name, arguments: params?.arguments ?? {} });
      reply({ jsonrpc: "2.0", id, result: { content: Array.isArray(result?.content) ? result.content : [{ type: "text", text: JSON.stringify(result ?? null, null, 2) }] } });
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
