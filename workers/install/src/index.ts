import { handle, type Bindings } from "./handler.js";

const worker = {
  fetch(request: Request, env: Bindings): Promise<Response> {
    return handle(request, env.BUCKET);
  },
};

export default worker;
