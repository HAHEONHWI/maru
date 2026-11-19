/** A failure of the `agent` wire, before `classify`. */
export class AgentError extends Error {
  readonly code: number | null;
  readonly stopReason: string | null;

  constructor(message: string, code: number | null, stopReason: string | null) {
    super(message);
    this.name = "AgentError";
    this.code = code;
    this.stopReason = stopReason;
  }
}
