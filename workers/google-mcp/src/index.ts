import { gatewayEnv, type Bindings } from "./env.js";
import { handle } from "./handler.js";

const fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init);

const worker = {
  fetch(request: Request, env: Bindings): Promise<Response> {
    return handle(request, gatewayEnv(env, fetchImpl));
  },
};

export default worker;
