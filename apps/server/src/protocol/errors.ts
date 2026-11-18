import type { ErrorCode } from "@chaeyn/maru-protocol";

/** A refusal a method handler returns to the caller as a protocol error. */
export class MethodError extends Error {
  override name = "MethodError";

  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}
