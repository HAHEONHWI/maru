export const FAKE_ACP_AGENT = String.raw`
import { createInterface } from "node:readline";
import { appendFileSync, existsSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";

const marker = process.env.ACP_FAKE_MARK ?? "";
const mark = (name, value) => {
  if (marker.length === 0) return;
  writeFileSync(join(marker, name), value);
};
mark("pid", String(process.pid));
const authMethod = process.env.ACP_FAKE_AUTH ?? "";
const signedInFile = process.env.ACP_FAKE_SIGNED_IN ?? "";
let authenticated = false;
const authRequired = () => {
  const error = new Error("Authentication required");
  error.data = { message: "Authentication required. Please run 'agent login' first, then call authenticate() with methodId '" + authMethod + "'." };
  return error;
};
const write = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const notify = (method, params) => write({ jsonrpc: "2.0", method, params });
const sessions = new Map();
const clientPending = new Map();
let nextSession = 1;
let nextClient = 1;
const agy = process.env.ACP_FAKE_AGY ?? "";

const stderrBytes = Number(process.env.ACP_FAKE_STDERR ?? "0");
if (Number.isFinite(stderrBytes) && stderrBytes > 0) {
  const chunk = Buffer.alloc(64 * 1024, "x");
  let left = stderrBytes;
  while (left > 0) {
    const size = Math.min(chunk.length, left);
    writeSync(2, chunk, 0, size);
    left -= size;
  }
}
const stderrUrl = process.env.ACP_FAKE_STDERR_URL ?? "";
if (stderrUrl.length > 0) {
  const cut = Math.min(12, stderrUrl.length);
  writeSync(2, stderrUrl.slice(0, cut));
  writeSync(2, stderrUrl.slice(cut));
}

const update = (sessionId, value) => notify("session/update", { sessionId, update: value });
const chunk = (sessionId, value) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });

function ask(method, params) {
  const id = "c" + String(nextClient);
  nextClient += 1;
  return new Promise((resolve, reject) => {
    clientPending.set(id, { resolve, reject });
    write({ jsonrpc: "2.0", id, method, params });
  });
}

async function handle(method, params, id) {
  if (marker.length > 0) appendFileSync(join(marker, "methods"), method + "\n");
  if (method === "initialize") return { protocolVersion: 1, agentCapabilities: {} };
  if (method === "authenticate" && authMethod.length > 0) {
    mark("auth-method", String(params.methodId ?? ""));
    if (params.methodId !== authMethod || signedInFile.length === 0 || !existsSync(signedInFile)) throw authRequired();
    authenticated = true;
    return {};
  }
  if (method === "session/new") {
    if (authMethod.length > 0 && !authenticated) throw authRequired();
    if (process.env.ACP_FAKE_SIGNED_OUT === "1") throw authRequired();
    const sessionId = "synthetic-session-" + String(nextSession);
    nextSession += 1;
    sessions.set(sessionId, { prompts: 0 });
    mark("cwd", params.cwd);
    if (process.env.ACP_FAKE_ENV !== undefined) mark("env", process.env[process.env.ACP_FAKE_ENV] ?? "");
    if (process.env.ACP_FAKE_CONFIG_MODELS !== undefined) {
      const values = process.env.ACP_FAKE_CONFIG_MODELS.split(",");
      const options = values.map((value) => ({ value, name: value }));
      return { sessionId, configOptions: [{ id: "model", name: "Model", category: "model", type: "select", currentValue: values[0], options }] };
    }
    if (process.env.ACP_FAKE_MODELS === undefined) return { sessionId };
    const ids = process.env.ACP_FAKE_MODELS === "1" ? ["fake-fast-low", "fake-deep-high"] : process.env.ACP_FAKE_MODELS.split(",");
    const availableModels = ids.map((modelId) => ({ modelId, name: modelId }));
    return { sessionId, models: { availableModels, currentModelId: ids[0] } };
  }
  if (method === "session/set_model") {
    mark("model", String(params.modelId ?? ""));
    return {};
  }
  if (method === "session/set_config_option") {
    mark("model", String(params.configId ?? "") + "=" + String(params.value ?? ""));
    return { configOptions: [] };
  }
  if (method === "session/prompt") return prompt(params, id);
  throw new Error("the fake agent has no " + method);
}

async function prompt(params, id) {
  const session = sessions.get(params.sessionId);
  if (session === undefined) throw new Error("unknown session");
  session.prompts += 1;
  session.cancelled = false;
  mark("prompts", String(session.prompts));
  const said = params.prompt.map((block) => block.text ?? "").join("\n");
  if (marker.length > 0) appendFileSync(join(marker, "prompt-log"), said + "\n");
  if (agy === "late") return latePrompt(params, id);
  if (agy === "orphans" || agy === "stuck") return orphanPrompt(params, id);
  chunk(params.sessionId, "working ");
  if (said.includes("DIE")) process.exit(3);
  if (said.includes("EXIT0")) {
    update(params.sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "call-exit",
      title: "Read",
      kind: "read",
      status: "in_progress",
      rawInput: {},
    });
    process.exit(0);
  }
  if (said.includes("HOLD")) {
    update(params.sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "call-hold",
      title: "Read",
      kind: "read",
      status: "in_progress",
      rawInput: {},
    });
    write({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-hold", status: "completed" });
    return undefined;
  }
  if (said.includes("SLOW")) {
    const opened = said.match(/OPENED=(\S+)/);
    chunk(params.sessionId, opened === null ? "waiting" : "waiting " + opened[1]);
    await new Promise((resolve) => {
      if (session.cancelled) {
        resolve();
        return;
      }
      session.wake = resolve;
    });
    return { stopReason: "cancelled" };
  }
  if (process.env.ACP_FAKE_PERMISSION === "1" && session.prompts === 1) {
    const choice = await ask("session/request_permission", {
      sessionId: params.sessionId,
      toolCall: { toolCallId: "call-perm" },
      options: [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    });
    const outcome = choice && choice.outcome ? choice.outcome : {};
    mark("permission", String(outcome.optionId ?? ""));
  }
  if (said.includes("TOOL")) {
    update(params.sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "call-1",
      title: "Read",
      kind: "read",
      status: "pending",
      rawInput: { path: "note.txt" },
    });
    update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "in_progress" });
    update(params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-1", status: "completed" });
  }
  const streamCount = Number(process.env.ACP_FAKE_STREAM ?? "0");
  if (Number.isInteger(streamCount) && streamCount > 0) {
    for (let index = 0; index < streamCount; index += 1) {
      if (session.cancelled) return { stopReason: "cancelled" };
      chunk(params.sessionId, "c" + String(index) + " ");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  const hold = process.env.ACP_FAKE_HOLD ?? "";
  while (hold.length > 0 && !existsSync(hold)) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  chunk(params.sessionId, "done");
  if (agy === "1") update(params.sessionId, { sessionUpdate: "usage_update", used: 1, size: 1 });
  return { stopReason: "end_turn" };
}

function orphanPrompt(params, id) {
  const sessionId = params.sessionId;
  chunk(sessionId, "reading ");
  for (const [callId, title] of [["call-file-1", "File DESIGN.md"], ["call-file-2", "File notes/plan.md"]]) {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: callId, title, kind: "read", status: "in_progress", rawInput: {} });
  }
  if (agy === "stuck") {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "call-async", title: "Run mcp_github_create_issue?", kind: "other", status: "in_progress", rawInput: {} });
  }
  chunk(sessionId, "all done");
  if (agy === "orphans") update(sessionId, { sessionUpdate: "usage_update", used: 4, size: 8 });
  return { stopReason: "end_turn", usage: { inputTokens: 4, outputTokens: 2 } };
}

async function latePrompt(params, id) {
  const sessionId = params.sessionId;
  chunk(sessionId, "working ");
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "call-read",
    title: "Running Read",
    kind: "read",
    status: "in_progress",
    rawInput: {},
  });
  update(sessionId, {
    sessionUpdate: "tool_call",
    toolCallId: "call-mcp",
    title: "Run mcp_github_create_issue?",
    kind: "other",
    status: "in_progress",
    rawInput: {},
  });
  write({
    jsonrpc: "2.0",
    id,
    result: {
      stopReason: "end_turn",
      usage: { inputTokens: 9, outputTokens: 5, cachedReadTokens: 3, thoughtTokens: 2 },
    },
  });
  mark("replied", "1");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await ask("session/request_permission", {
    sessionId,
    toolCall: { toolCallId: "call-read" },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "reject", name: "Reject", kind: "reject_once" },
    ],
  });
  mark("detached", "1");
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-read", status: "completed" });
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "call-mcp", status: "completed" });
  chunk(sessionId, "done");
  update(sessionId, { sessionUpdate: "usage_update", used: 9, size: 14 });
  mark("settled", "1");
}

if (process.env.ACP_FAKE_STDERR_HANG === "1") {
  setInterval(() => undefined, 1000);
} else {
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line.trim() === "") return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method === undefined) {
    const pending = message.id === undefined ? undefined : clientPending.get(message.id);
    if (pending === undefined) return;
    clientPending.delete(message.id);
    if (message.error === undefined) pending.resolve(message.result);
    else pending.reject(new Error("the client rejected the request"));
    return;
  }
  if (message.id === undefined) {
    if (message.method !== "session/cancel") return;
    const session = sessions.get(message.params.sessionId);
    if (session === undefined) return;
    session.cancelled = true;
    mark("cancel", "cancel");
    if (session.wake !== undefined) session.wake();
    return;
  }
  handle(message.method, message.params, message.id).then(
    (result) => {
      if (result === undefined) return;
      write({ jsonrpc: "2.0", id: message.id, result });
    },
    (error) =>
      write({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: error instanceof Error ? error.message : "error", ...(error.data === undefined ? {} : { data: error.data }) },
      }),
  );
});
}
`;
