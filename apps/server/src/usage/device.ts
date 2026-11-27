import type { DeviceRequestHandler } from "../join/requests.js";
import { readAgent, readFailure, systemUsageDeps, type UsageDeps } from "./read.js";

/** A joined device answers `usage.read` with its own CLI, so the primary sees this device's account. */
export function usageRequestHandlers(options: {
  readonly runEnv: NodeJS.ProcessEnv;
  readonly usage?: UsageDeps;
}): { readonly "usage.read": DeviceRequestHandler<"usage.read"> } {
  return {
    "usage.read": async (params) => {
      const deps = options.usage ?? systemUsageDeps(options.runEnv, () => new Date());
      try {
        const reading = await readAgent(params.agent, deps);
        return { plan: reading.plan, limits: [...reading.limits], unknown: reading.unknown };
      } catch (error) {
        return { plan: null, limits: [], unknown: readFailure(params.agent, error) };
      }
    },
  };
}
