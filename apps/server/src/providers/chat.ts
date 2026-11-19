import { classifyChatCompletions } from "./classify.js";
import { listModels, providerCall, streamWire } from "./http.js";
import { ProviderError, isHttpAccount, type Provider } from "./types.js";

export const chatProvider: Provider = {
  wire: "chat-completions",
  models: async (account, options) => ({
    models: await listModels(requireHttp(account), providerCall("chat-completions", options)),
    builtIn: false,
  }),
  stream: (request, account, options) =>
    streamWire("chat-completions", request, requireHttp(account), providerCall("chat-completions", options)),
  classify: classifyChatCompletions,
};

function requireHttp(account: Parameters<Provider["models"]>[0]) {
  if (!isHttpAccount(account)) {
    throw new ProviderError("chat-completions", "the agent wire has its own adapter", undefined, {}, null);
  }
  return account;
}
