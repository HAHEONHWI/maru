export const FAKE_ACP_AGENT = String.raw`
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const marker = process.env.ACP_FAKE_MARK ?? "";
const mark = (name, value) => {
  if (marker.length === 0) return;
  writeFileSync(join(marker, name), value);
};
const write = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const notify = (method, params) => write({ jsonrpc: "2.0", method, params });
const sessions = new Map();
let nextSession = 1;

const update = (sessionId, value) => notify("session/update", { sessionId, update: value });
const chunk = (sessionId, value) =>
  update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });

async function handle(method, params) {
  if (method === "initialize") return { protocolVersion: 1, agentCapabilities: {} };
  if (method === "session/new") {
    const sessionId = "synthetic-session-" + String(nextSession);
    nextSession += 1;
    sessions.set(sessionId, { prompts: 0 });
    mark("cwd", params.cwd);
    if (process.env.ACP_FAKE_ENV !== undefined) mark("env", process.env[process.env.ACP_FAKE_ENV] ?? "");
    return { sessionId };
  }
  if (method === "session/prompt") return prompt(params);
  throw new Error("the fake agent has no " + method);
}

async function prompt(params) {
  const session = sessions.get(params.sessionId);
  if (session === undefined) throw new Error("unknown session");
  session.prompts += 1;
  session.cancelled = false;
  mark("prompts", String(session.prompts));
  const said = params.prompt.map((block) => block.text ?? "").join("\n");
  chunk(params.sessionId, "working ");
  if (said.includes("DIE")) process.exit(3);
  if (said.includes("SLOW")) {
    chunk(params.sessionId, "waiting");
    await new Promise((resolve) => {
      if (session.cancelled) {
        resolve();
        return;
      }
      session.wake = resolve;
    });
    return { stopReason: "cancelled" };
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
  chunk(params.sessionId, "done");
  return { stopReason: "end_turn" };
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line.trim() === "") return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method === undefined) return;
  if (message.id === undefined) {
    if (message.method !== "session/cancel") return;
    const session = sessions.get(message.params.sessionId);
    if (session === undefined) return;
    session.cancelled = true;
    mark("cancel", "cancel");
    if (session.wake !== undefined) session.wake();
    return;
  }
  handle(message.method, message.params).then(
    (result) => write({ jsonrpc: "2.0", id: message.id, result }),
    (error) =>
      write({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: error instanceof Error ? error.message : "error" },
      }),
  );
});
`;
