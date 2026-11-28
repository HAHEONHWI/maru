export const STEP_LIMIT_FAILURE = "invalid request: the step limit was reached";

export class AgentError extends Error {
  readonly code: number | null;
  readonly stopReason: string | null;
  readonly data: unknown;

  constructor(message: string, code: number | null, stopReason: string | null, data?: unknown) {
    super(message);
    this.name = "AgentError";
    this.code = code;
    this.stopReason = stopReason;
    this.data = data;
  }
}
