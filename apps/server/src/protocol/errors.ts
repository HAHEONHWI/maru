import type { ErrorCode } from "@chaeyn/maru-protocol";

export class MethodError extends Error {
  override name = "MethodError";

  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}
