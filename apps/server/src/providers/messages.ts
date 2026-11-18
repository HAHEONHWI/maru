import { classifyMessages } from "./classify.js";
import { listModels, providerCall, streamWire } from "./http.js";
import type { Provider } from "./types.js";

/** Anthropic's `messages` wire. */
export const messagesProvider: Provider = {
  wire: "messages",
  models: (account, options) => listModels(account, providerCall("messages", options)),
  stream: (request, account, options) => streamWire("messages", request, account, providerCall("messages", options)),
  classify: classifyMessages,
};
