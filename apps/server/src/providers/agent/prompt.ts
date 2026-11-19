import type { ModelContent, ModelRequest } from "../types.js";

export type TextBlock = { readonly type: "text"; readonly text: string };

/** One fresh ACP session gets Maru's context as text blocks (spec 0027 §2.2). */
export function promptBlocks(request: ModelRequest): TextBlock[] {
  const blocks: TextBlock[] = [];
  if (request.system !== undefined && request.system.length > 0) blocks.push({ type: "text", text: request.system });
  for (const message of request.messages) blocks.push({ type: "text", text: blockText(message) });
  if (blocks.length === 0) blocks.push({ type: "text", text: "" });
  return blocks;
}

function blockText(message: ModelContent): string {
  if (message.role === "assistant") {
    const calls = (message.toolCalls ?? []).map((call) => `${call.name} ${call.arguments}`).join("\n");
    if (message.text.length === 0) return calls;
    if (calls.length === 0) return message.text;
    return `${message.text}\n${calls}`;
  }
  return message.text;
}
