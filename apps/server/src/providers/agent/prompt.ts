import type { ModelContent, ModelRequest } from "../types.js";
import { fileLines, imageBlocks, type PromptBlock } from "./image-part.js";

export type TextBlock = { readonly type: "text"; readonly text: string };

export type { PromptBlock } from "./image-part.js";

/**
 * The blocks for one `session/prompt`. Images and files ride only on a user message, so each user message
 * sends its text first, then its images, then one line per file. `images` says whether the adapter takes
 * image blocks in a prompt at all; when it does not, each image becomes a line naming its stored path.
 */
export function promptBlocks(request: ModelRequest, images: boolean): PromptBlock[] {
  const blocks: PromptBlock[] = [];
  if (request.system !== undefined && request.system.length > 0) blocks.push({ type: "text", text: request.system });
  for (const message of request.messages) {
    blocks.push({ type: "text", text: blockText(message) });
    if (message.role !== "user") continue;
    blocks.push(...imageBlocks(message.images ?? [], images));
    blocks.push(...fileLines(message.files ?? []));
  }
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
