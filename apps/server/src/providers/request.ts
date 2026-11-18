import type { Wire } from "./reduce.js";
import { ProviderError, type ModelContent, type ModelRequest, type ModelTool } from "./types.js";

/** Sent when the caller does not set `maxTokens`. Anthropic requires one. */
export const DEFAULT_MAX_TOKENS = 4096;

export const WIRE_PATH: Record<Wire, string> = {
  messages: "/messages",
  responses: "/responses",
  "chat-completions": "/chat/completions",
};

export type BuiltRequest = {
  readonly path: string;
  readonly body: Readonly<Record<string, unknown>>;
};

/** The JSON body for one `messages` or `responses` call. The key is not in the body. */
export function buildRequest(wire: "messages" | "responses", request: ModelRequest): BuiltRequest {
  const maxTokens = request.maxTokens ?? DEFAULT_MAX_TOKENS;
  if (wire === "messages") {
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: maxTokens,
      stream: true,
      messages: messagesOf(request.messages),
    };
    if (request.system !== undefined && request.system.length > 0) body.system = request.system;
    const tools = request.tools?.map(messageTool);
    if (tools !== undefined && tools.length > 0) body.tools = tools;
    return { path: WIRE_PATH.messages, body };
  }
  const body: Record<string, unknown> = {
    model: request.model,
    stream: true,
    store: false,
    max_output_tokens: maxTokens,
    include: ["reasoning.encrypted_content"],
    input: responsesOf(request.messages),
  };
  if (request.system !== undefined && request.system.length > 0) body.instructions = request.system;
  const tools = request.tools?.map(responseTool);
  if (tools !== undefined && tools.length > 0) body.tools = tools;
  return { path: WIRE_PATH.responses, body };
}

function messageTool(tool: ModelTool): Readonly<Record<string, unknown>> {
  return { name: tool.name, description: tool.description, input_schema: tool.parameters };
}

function responseTool(tool: ModelTool): Readonly<Record<string, unknown>> {
  const strict = tool.parameters.additionalProperties === false;
  return {
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    ...(strict ? { strict: true } : {}),
  };
}

function messagesOf(messages: readonly ModelContent[]): unknown[] {
  const out: unknown[] = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index];
    if (message === undefined) break;
    if (message.role === "tool") {
      const blocks: unknown[] = [];
      while (index < messages.length && messages[index]?.role === "tool") {
        const tool = messages[index];
        if (tool === undefined || tool.role !== "tool") break;
        blocks.push({ type: "tool_result", tool_use_id: tool.callId, content: tool.text });
        index += 1;
      }
      out.push({ role: "user", content: blocks });
      continue;
    }
    if (message.role === "user") {
      out.push({ role: "user", content: message.text });
    } else {
      out.push({ role: "assistant", content: assistantContent(message) });
    }
    index += 1;
  }
  return out;
}

function assistantContent(message: Extract<ModelContent, { role: "assistant" }>): unknown {
  const calls = message.toolCalls ?? [];
  if (calls.length === 0) return message.text;
  const blocks: unknown[] = [];
  if (message.text.length > 0) blocks.push({ type: "text", text: message.text });
  for (const call of calls) {
    blocks.push({ type: "tool_use", id: call.id, name: call.name, input: parseArguments(call.arguments) });
  }
  return blocks;
}

function responsesOf(messages: readonly ModelContent[]): unknown[] {
  const input: unknown[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      input.push({ role: "user", content: message.text });
      continue;
    }
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.callId, output: message.text });
      continue;
    }
    if (message.output !== undefined && message.output.length > 0) {
      input.push(...message.output);
      continue;
    }
    if (message.text.length > 0) input.push({ role: "assistant", content: message.text });
    for (const call of message.toolCalls ?? []) {
      input.push({
        type: "function_call",
        call_id: call.id,
        name: call.name,
        arguments: call.arguments.length > 0 ? call.arguments : "{}",
      });
    }
  }
  return input;
}

function parseArguments(text: string): unknown {
  if (text.trim().length === 0) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProviderError("messages", "a tool call's arguments are not JSON", 400, {}, {
      error: { type: "invalid_request_error", message: "a tool call's arguments are not JSON" },
    });
  }
}
