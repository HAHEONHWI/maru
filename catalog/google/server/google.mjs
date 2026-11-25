import { definitions, invoke, isProduct, redactText } from "./tools.mjs";

const MODE = process.argv[2] ?? "";
const API_BASE = (process.env.GOOGLE_API_BASE ?? "https://www.googleapis.com").replace(/\/+$/, "");
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL ?? "https://oauth2.googleapis.com/token";
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? "";
const REFRESH_TOKEN = process.env.GOOGLE_REFRESH_TOKEN ?? "";

const hidden = [CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN].filter((value) => value.length >= 4);
let access = { token: "", expiresAt: 0 };

function redact(text) {
  return redactText(text, hidden);
}

function fail(message) {
  throw new Error(redact(message));
}

function requireCredentials() {
  if (CLIENT_ID.length === 0 || CLIENT_SECRET.length === 0 || REFRESH_TOKEN.length === 0) {
    fail("this connector needs the client id, the client secret, and a refresh token");
  }
}

async function accessToken() {
  if (access.token.length > 0 && Date.now() < access.expiresAt) return access.token;
  requireCredentials();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: REFRESH_TOKEN,
      grant_type: "refresh_token",
    }).toString(),
  });
  const text = await response.text();
  if (!response.ok) fail(`the token refresh failed (${response.status}): ${text}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("the token refresh returned a body that is not JSON");
  }
  const token = typeof parsed.access_token === "string" ? parsed.access_token : "";
  if (token.length === 0) fail("the token refresh returned no access token");
  const seconds = typeof parsed.expires_in === "number" && parsed.expires_in > 0 ? parsed.expires_in : 300;
  if (token.length >= 4 && !hidden.includes(token)) hidden.push(token);
  access = { token, expiresAt: Date.now() + Math.max(seconds - 60, 30) * 1000 };
  return access.token;
}

async function api(path, init = {}) {
  const token = await accessToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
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
    fail(`the Google API answered ${response.status}: ${typeof body === "string" ? body : JSON.stringify(body)}`);
  }
  return body;
}

if (!isProduct(MODE)) {
  process.stderr.write(`unknown mode ${MODE}\n`);
  process.exit(2);
}

const toolDefinitions = definitions(MODE);

function reply(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function call(name, args) {
  if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
    return { isError: true, text: "the arguments must be an object" };
  }
  try {
    return { result: await invoke(MODE, name, args ?? {}, api) };
  } catch (error) {
    return { isError: true, text: redact(error instanceof Error ? error.message : "the call failed") };
  }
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
        serverInfo: { name: `google-${MODE}`, version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "ping") {
    reply({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  if (method === "tools/list") {
    reply({ jsonrpc: "2.0", id, result: { tools: toolDefinitions } });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const outcome = await call(name, params?.arguments);
    if (outcome.isError === true) {
      reply({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: outcome.text }], isError: true } });
      return;
    }
    reply({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }] },
    });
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
