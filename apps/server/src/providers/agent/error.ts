export const STEP_LIMIT_FAILURE = "invalid request: the step limit was reached";

export class AgentError extends Error {
  readonly code: number | null;
  readonly stopReason: string | null;
  readonly data: unknown;
  readonly engine: string | null;

  constructor(message: string, code: number | null, stopReason: string | null, data?: unknown, engine: string | null = null) {
    super(message);
    this.name = "AgentError";
    this.code = code;
    this.stopReason = stopReason;
    this.data = data;
    this.engine = engine;
  }
}

export function fromEngine(error: unknown, engine: string): unknown {
  if (!(error instanceof AgentError) || error.engine !== null) return error;
  return new AgentError(error.message, error.code, error.stopReason, error.data, engine);
}

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOISE = [/^npm (?:error|ERR!)(?:\s+\S+)?$/, /A complete log of this run/, /This is related to npm not being able/];

export function lastOutputLine(output: string): string | undefined {
  const line = output
    .split(/\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !NOISE.some((pattern) => pattern.test(part)))
    .at(-1);
  return line?.replace(EMAIL_PATTERN, "[email]").slice(0, 300);
}
