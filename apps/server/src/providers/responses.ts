import { classifyResponses } from "./classify.js";
import { listModels, providerCall, streamWire } from "./http.js";
import type { Provider } from "./types.js";

/** OpenAI's `responses` wire. */
export const responsesProvider: Provider = {
  wire: "responses",
  models: (account, options) => listModels(account, providerCall("responses", options)),
  stream: (request, account, options) => streamWire("responses", request, account, providerCall("responses", options)),
  classify: classifyResponses,
};
