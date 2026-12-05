import { AgentError } from "./error.js";
import { field } from "./jsonrpc.js";

export const API_STATUS = "apiStatus";

export function apiStatusOf(error: unknown): number | null {
  if (!(error instanceof AgentError)) return null;
  const status = field(error.data, API_STATUS);
  return typeof status === "number" ? status : null;
}
