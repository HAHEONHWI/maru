import type { ModelContent, ToolCall } from "../providers/index.js";
import type { StoredMessage } from "../conversations/messages.js";

/**
 * Model input for one call, oldest first.
 * Text before a tool call is the assistant turn's narration. On `responses`,
 * `output` is `done.output` from that call and is sent back as input.
 */
export function toContents(rows: readonly StoredMessage[]): ModelContent[] {
  const out: ModelContent[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    if (row === undefined) break;
    if (row.message.kind === "step") {
      const batch = row.step?.batch ?? "";
      const group: StoredMessage[] = [];
      while (index < rows.length) {
        const next = rows[index];
        if (next === undefined || next.message.kind !== "step" || (next.step?.batch ?? "") !== batch) break;
        group.push(next);
        index += 1;
      }
      pushSteps(out, group);
      continue;
    }
    pushRow(out, row);
    index += 1;
  }
  return out;
}

/**
 * A routine turn reads its prompt and its own steps, not the chat history.
 * Every other trigger reads the conversation.
 */
export function contextFor(
  rows: readonly StoredMessage[],
  turn: { readonly id: string; readonly trigger: string },
  routinePrompt: string | null,
): ModelContent[] {
  if (turn.trigger !== "routine") return toContents(rows);
  const own = rows.filter((row) => row.message.turn === turn.id);
  return [{ role: "user", text: routinePrompt ?? "" }, ...toContents(own)];
}

function pushRow(out: ModelContent[], row: StoredMessage): void {
  const message = row.message;
  switch (message.kind) {
    case "user":
      out.push({ role: "user", text: message.text });
      return;
    case "assistant":
    case "card":
      out.push(assistant(message.kind === "assistant" ? message.text : message.text, row.output, undefined));
      return;
    case "step":
    case "event":
      return;
    default: {
      const unreachable: never = message;
      void unreachable;
    }
  }
}

function pushSteps(out: ModelContent[], group: readonly StoredMessage[]): void {
  const first = group[0];
  if (first === undefined) return;
  const calls: ToolCall[] = [];
  for (const row of group) {
    const step = row.step;
    if (step === null) continue;
    const call: ToolCall = {
      id: step.callId,
      name: step.tool,
      arguments: step.arguments,
      ...(step.extra === undefined ? {} : { extra: step.extra }),
    };
    calls.push(call);
  }
  const narration = first.step?.narration ?? "";
  out.push(assistant(narration, first.step?.output ?? first.output, calls));
  for (const row of group) {
    const step = row.step;
    if (step === null) continue;
    out.push({ role: "tool", callId: step.callId, text: step.result ?? "" });
  }
}

function assistant(text: string, output: readonly unknown[] | null | undefined, toolCalls: readonly ToolCall[] | undefined): ModelContent {
  const calls = toolCalls !== undefined && toolCalls.length > 0 ? toolCalls : undefined;
  const echoed = output !== undefined && output !== null && output.length > 0 ? output : undefined;
  if (calls !== undefined && echoed !== undefined) return { role: "assistant", text, toolCalls: calls, output: echoed };
  if (calls !== undefined) return { role: "assistant", text, toolCalls: calls };
  if (echoed !== undefined) return { role: "assistant", text, output: echoed };
  return { role: "assistant", text };
}
