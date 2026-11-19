import { classifyMessages } from "./classify.js";
import { listModels, providerCall, streamWire } from "./http.js";
import { ProviderError, isHttpAccount, type Provider } from "./types.js";

/** Anthropic's `messages` wire. */
export const messagesProvider: Provider = {
  wire: "messages",
  models: async (account, options) => ({
    models: await listModels(requireHttp(account), providerCall("messages", options)),
    builtIn: false,
  }),
  stream: (request, account, options) => streamWire("messages", request, requireHttp(account), providerCall("messages", options)),
  classify: classifyMessages,
};

function requireHttp(account: Parameters<Provider["models"]>[0]) {
  if (!isHttpAccount(account)) {
    throw new ProviderError("messages", "the agent wire has its own adapter", undefined, {}, null);
  }
  return account;
}
