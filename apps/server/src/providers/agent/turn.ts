import { randomUUID } from "node:crypto";
import { approveToolCall } from "../../approvals/tool.js";
import { clipText, insertMessage, updateStep, type StepData } from "../../conversations/messages.js";
import { appendEvent, withTransaction } from "../../db/database.js";
import type { LoopHost, StoredToolCall, ToolOutcome } from "../../loop/engine.js";
import { redactStoredText } from "../../tools/redact.js";
import type { AgentToolCall, AgentToolResult } from "../types.js";
import { STEP_LIMIT_NOTE } from "../../loop/step-limit.js";

export type ToolBudget = { n: number };

const LIMIT_TEXT = "the step limit was reached";

export async function runAgentTool(input: {
  readonly host: LoopHost;
  readonly botId: string;
  readonly conversationId: string;
  readonly turnId: string;
  readonly batch: string;
  readonly signal: AbortSignal;
  readonly limit: number;
  readonly budget: ToolBudget;
  readonly call: AgentToolCall;
  readonly execute: (call: StoredToolCall) => Promise<ToolOutcome>;
  /** The id of the draft its narration streamed under, so the step takes that draft's place. */
  readonly messageId?: string | null;
}): Promise<AgentToolResult> {
  const now = input.host.now().toISOString();
  const messageId = input.messageId ?? randomUUID();
  const callId = input.call.callId.length > 0 ? input.call.callId : randomUUID();
  const name = input.call.name.length > 0 ? input.call.name : "tool";
  const args = argumentsText(input.call.arguments);
  const narration = input.call.narration.length > 0 ? clipText(input.call.narration) : null;
  if (input.budget.n >= input.limit - 1) {
    writeStep(input, messageId, failedStep(name, callId, args, narration, input.batch), now);
    // The model reads why it stopped and what to do; the stored step keeps the short reason.
    return { text: STEP_LIMIT_NOTE, isError: true };
  }
  input.budget.n += 1;
  const running: StepData = {
    tool: name,
    status: "running",
    summary: "",
    narration,
    callId,
    arguments: args,
    batch: input.batch,
  };
  writeStep(input, messageId, running, now);
  const outcome = await approveToolCall(
    input.host,
    {
      id: callId,
      name,
      arguments: args,
      botId: input.botId,
      conversationId: input.conversationId,
      turnId: input.turnId,
      messageId,
      signal: input.signal,
    },
    input.execute,
  );
  const stored: StepData = {
    ...running,
    status: outcome.status,
    summary: clipText(redactStoredText(outcome.summary)),
    result: clipText(redactStoredText(outcome.text)),
  };
  withTransaction(input.host.db, () => {
    updateStep(input.host.db, messageId, stored);
    appendEvent(input.host.db, { type: "message", ref: messageId, createdAt: input.host.now().toISOString() });
  });
  input.host.hub.flush();
  return {
    text: stored.result ?? "",
    isError: outcome.status !== "done",
    ...(outcome.content === undefined ? {} : { content: outcome.content }),
  };
}

function failedStep(name: string, callId: string, args: string, narration: string | null, batch: string): StepData {
  return {
    tool: name,
    status: "failed",
    summary: LIMIT_TEXT,
    narration,
    callId,
    arguments: args,
    batch,
    result: LIMIT_TEXT,
  };
}

function writeStep(
  input: { readonly host: LoopHost; readonly conversationId: string; readonly botId: string; readonly turnId: string },
  messageId: string,
  data: StepData,
  now: string,
): void {
  withTransaction(input.host.db, () => {
    insertMessage(input.host.db, {
      id: messageId,
      conversationId: input.conversationId,
      kind: "step",
      authorBotId: input.botId,
      turnId: input.turnId,
      text: data.summary,
      data,
      createdAt: now,
      unread: false,
    });
    appendEvent(input.host.db, { type: "message", ref: messageId, createdAt: now });
  });
  input.host.hub.flush();
}

function argumentsText(value: unknown): string {
  if (typeof value === "string") return value.length > 0 ? value : "{}";
  try {
    const text = JSON.stringify(value ?? {});
    return typeof text === "string" && text.length > 0 ? text : "{}";
  } catch {
    return "{}";
  }
}
