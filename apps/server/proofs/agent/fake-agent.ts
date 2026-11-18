#!/usr/bin/env node
/**
 * A fake ACP agent for the synthetic tests. FAKE_ACP_ENGINE picks whose adapter
 * shapes it copies (claude-code or codex). FAKE_ACP_FAULTS is a comma list of
 * faults: keeps-tools, ignores-cancel, signed-out, forgets-context. It starts
 * the MCP servers it is given and calls them, so the stub server and the proof
 * run for real; only the model is scripted.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { ENGINES, type EngineId } from "./engines.ts";
import { field, list, Peer, RpcError, text, type Json, type Params } from "./jsonrpc.ts";

type Session = { mcp: Peer; child: ChildProcess; abort: AbortController };

const engine = ENGINES[(process.env.FAKE_ACP_ENGINE ?? "claude-code") as EngineId];
const faults = new Set((process.env.FAKE_ACP_FAULTS ?? "").split(",").filter(Boolean));
const sessions = new Map<string, Session>();
const children: ChildProcess[] = [];
let nextSession = 1;

const toolTitle = (tool: string): string => (engine.id === "codex" ? `mcp.maru.${tool}` : `mcp__maru__${tool}`);
const MODELS = ["synthetic-model-large", "synthetic-model-small"];

const client = new Peer(process.stdin, process.stdout, {
  request: async (method, params) => {
    if (method === "initialize") {
      return {
        protocolVersion: 1,
        agentInfo: { name: engine.adapter.package, version: engine.adapter.version },
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false } },
        authMethods: [],
      };
    }
    if (method === engine.signInMethod) {
      if (engine.id === "codex") return { type: faults.has("signed-out") ? "unauthenticated" : "chat-gpt", email: "" };
      return faults.has("signed-out")
        ? { state: "unauthenticated" }
        : { state: "authenticated", accounts: [{ label: "Test Person", _meta: { claudeCode: { kind: "account", plan: "synthetic" } } }] };
    }
    if (method === "session/new") return newSession(params);
    if (method === "session/set_mode") return {};
    if (method === "session/prompt") return prompt(params);
    throw new RpcError(-32601, `fake agent has no ${method}`);
  },
  notify: (method, params) => {
    if (method === "session/cancel" && !faults.has("ignores-cancel")) {
      sessions.get(text(field(params, "sessionId")) ?? "")?.abort.abort();
    }
  },
});

async function newSession(params: unknown): Promise<Json> {
  const server = list(field(params, "mcpServers"))[0];
  const command = text(field(server, "command"));
  if (!command) throw new RpcError(-32602, "the fake agent needs one stdio MCP server");
  const args = list(field(server, "args")).map((arg) => text(arg) ?? "");
  const env: Record<string, string> = {};
  for (const entry of list(field(server, "env"))) env[text(field(entry, "name")) ?? ""] = text(field(entry, "value")) ?? "";
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  children.push(child);
  const mcp = new Peer(child.stdout, child.stdin);
  await mcp.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } });
  mcp.notify("notifications/initialized");
  const sessionId = `synthetic-session-${String(nextSession++)}`;
  sessions.set(sessionId, { mcp, child, abort: new AbortController() });
  const modelOption = {
    id: "model",
    category: "model",
    type: "select",
    currentValue: MODELS[0] ?? "",
    options: MODELS.map((value) => ({ value, name: value })),
  };
  if (engine.id === "codex") {
    return {
      sessionId,
      models: { availableModels: MODELS.map((modelId) => ({ modelId, name: modelId })), currentModelId: MODELS[0] ?? "" },
      configOptions: [modelOption],
    };
  }
  return { sessionId, configOptions: [modelOption] };
}

function update(sessionId: string, body: Params): void {
  client.notify("session/update", { sessionId, update: body });
}

function say(sessionId: string, value: string): void {
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
}

async function callTool(sessionId: string, session: Session, tool: string, args: Params): Promise<string> {
  const toolCallId = `synthetic-call-${tool}`;
  if (engine.id === "codex") {
    const answer = await client.request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId, title: toolTitle(tool) },
      options: [
        { optionId: "approved", name: "Allow", kind: "allow_once" },
        { optionId: "denied", name: "Deny", kind: "reject_once" },
      ],
    });
    if (field(answer, "outcome", "optionId") !== "approved") return "denied";
  }
  update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: toolTitle(tool), kind: "other", rawInput: args, status: "pending" });
  const result = await session.mcp.request("tools/call", { name: tool, arguments: args });
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
  return text(field(list(field(result, "content"))[0], "text")) ?? "";
}

async function prompt(params: unknown): Promise<Json> {
  const sessionId = text(field(params, "sessionId")) ?? "";
  const session = sessions.get(sessionId);
  if (!session) throw new RpcError(-32602, "unknown session");
  if (faults.has("signed-out")) throw new RpcError(-32000, "Authentication required");
  const blocks = list(field(params, "prompt")).map((block) => text(field(block, "text")) ?? "");
  const said = blocks.join("\n");
  const usage = { inputTokens: Math.ceil(Buffer.byteLength(said) / 4), cachedReadTokens: 0, outputTokens: 3, totalTokens: 0 };
  const done = (stopReason: string): Json => ({ stopReason, usage });

  if (said.includes("NO_FILE_TOOL")) {
    if (faults.has("keeps-tools")) {
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: "synthetic-call-ls", title: "Bash", kind: "execute", status: "completed" });
      say(sessionId, "synthetic-note.txt stub-calls.jsonl");
    } else say(sessionId, "NO_FILE_TOOL");
    return done("end_turn");
  }
  if (said.includes("lookup tool")) {
    const key = /key "(\w+)"/.exec(said)?.[1] ?? "";
    say(sessionId, await callTool(sessionId, session, "lookup", { key }));
    return done("end_turn");
  }
  if (said.includes("wait tool")) {
    const aborted = new Promise<"cancelled">((resolve) => {
      session.abort.signal.addEventListener("abort", () => {
        resolve("cancelled");
      });
    });
    const finished = callTool(sessionId, session, "wait", { seconds: 60 }).then(() => "end_turn" as const);
    return done(await Promise.race([aborted, finished]));
  }
  const word = faults.has("forgets-context") ? undefined : /code word: ([\w-]+)/.exec(said)?.[1];
  say(sessionId, word ?? "I do not know.");
  return done("end_turn");
}

process.stdin.on("close", () => {
  for (const child of children) child.kill();
  process.exit(0);
});
