import { classifyMessages } from "./classify.js";
import { listModels, providerCall, streamWire } from "./http.js";
import type { Provider } from "./types.js";

/** Anthropic's `messages` wire. */
export const messagesProvider: Provider = {
  wire: "messages",
  models: async (account, options) => ({
    models: await listModels(account, providerCall("messages", options)),
    builtIn: false,
  }),
  stream: (request, account, options) => streamWire("messages", request, account, providerCall("messages", options)),
  classify: classifyMessages,
};
