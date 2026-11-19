import { messagesProvider } from "./messages.js";
import { responsesProvider } from "./responses.js";
import type { Provider } from "./types.js";

export { classifyMessages, classifyResponses, safeMessage } from "./classify.js";
export { ANTHROPIC_VERSION, credentialHeaders, redactSecret, streamHeaders } from "./http.js";
export { buildRequest, DEFAULT_MAX_TOKENS, WIRE_PATH } from "./request.js";
export { liveReduce, reduce, reduceWire, errorSignal } from "./reduce.js";
export { readSse, parseSse, SseParser } from "./sse.js";
export { messagesProvider } from "./messages.js";
export { responsesProvider } from "./responses.js";
export { Cancelled, ProviderError } from "./types.js";

export type {
  Failure,
  FailureAction,
  FailureClass,
  FetchLike,
  ModelCatalog,
  ModelContent,
  ModelEvent,
  ModelRequest,
  ModelTool,
  Provider,
  ProviderAccount,
  ProviderCallOptions,
  Stop,
  ToolCall,
  Wire,
} from "./types.js";

export const DEFAULT_BASE_URL = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
} as const;

/** The wire a phase-1 provider speaks. `chat-completions` and `agent` are later tasks. */
export function wireForProvider(provider: string): "messages" | "responses" | undefined {
  if (provider === "anthropic") return "messages";
  if (provider === "openai") return "responses";
  return undefined;
}

/** The adapter for a wire. Task 1.3 calls this and then `stream` / `classify`. */
export function providerFor(wire: "messages" | "responses"): Provider {
  return wire === "messages" ? messagesProvider : responsesProvider;
}
