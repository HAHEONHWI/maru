import type { ModelContent } from "./types.js";

/**
 * Index of the first message of this turn's new input.
 *
 * Image bytes belong to the user messages after the previous assistant reply. A tool call in this turn
 * is not that reply, so the picture stays on the next request. A new user message that brings its own
 * image starts the turn even when the previous one stopped on a tool call.
 */
export function newTurnFrom(messages: readonly ModelContent[]): number {
  const assistant = lastIndex(messages, (message) => message.role === "assistant");
  if (assistant === -1) return 0;
  const pictured = picturedUserFrom(messages, assistant + 1);
  if (pictured !== -1) return pictured;
  return lastIndex(messages, (message) => message.role === "assistant" && (message.toolCalls?.length ?? 0) === 0) + 1;
}

function picturedUserFrom(messages: readonly ModelContent[], from: number): number {
  let firstUser = -1;
  for (let index = from; index < messages.length; index += 1) {
    const message = messages[index];
    if (message === undefined || message.role !== "user") continue;
    if (firstUser === -1) firstUser = index;
    if ((message.images?.length ?? 0) > 0) return firstUser;
  }
  return -1;
}

function lastIndex(messages: readonly ModelContent[], match: (message: ModelContent) => boolean): number {
  let found = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message !== undefined && match(message)) found = index;
  }
  return found;
}
