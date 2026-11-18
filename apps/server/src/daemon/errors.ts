/** A failure the daemon or the CLI can explain in one line. */
export class DaemonError extends Error {
  override name = "DaemonError";

  readonly code: string;

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

/** A bad invocation. The CLI prints usage and exits 2. */
export class UsageError extends Error {
  override name = "UsageError";
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}
