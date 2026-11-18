import { isPlainObject } from "@chaeyn/maru-protocol";
import { errorSignal, type ErrorSignal, type Stop } from "./reduce.js";
import { Cancelled, ProviderError, type Failure, type FailureAction, type FailureClass } from "./types.js";

const ACTION: Record<Failure, FailureAction> = {
  rate_limit: "retry",
  overload: "retry",
  network: "retry",
  auth: "skip",
  quota: "skip",
  model_not_found: "skip",
  context_too_long: "compact",
  refusal: "stop",
  invalid_request: "stop",
  cancelled: "stop",
};

const STOPS: readonly Stop[] = ["end", "tool_use", "max_tokens", "refusal", "context_window", "content_filter", "error"];

function isStop(value: string): value is Stop {
  return (STOPS as readonly string[]).includes(value);
}

/** `classify` for the `messages` wire (Anthropic). */
export function classifyMessages(error: unknown): FailureClass {
  const early = classifyStop(error);
  if (early !== undefined) return early;
  const signal = readSignal(error);
  if (signal === undefined) return network(error);
  return classifyMessagesSignal(signal);
}

/** `classify` for the `responses` wire (OpenAI). */
export function classifyResponses(error: unknown): FailureClass {
  const early = classifyStop(error);
  if (early !== undefined) return early;
  const signal = readSignal(error);
  if (signal === undefined) return network(error);
  return classifyResponsesSignal(signal);
}

function classifyStop(error: unknown): FailureClass | undefined {
  if (error instanceof Cancelled || (error instanceof Error && error.name === "AbortError")) {
    return result("cancelled", "cancelled", null);
  }
  const stop = readStop(error);
  if (stop === undefined || stop === "error") return undefined;
  if (stop === "refusal" || stop === "content_filter") {
    return result("refusal", messageOf(error) || "the provider refused the request", null);
  }
  if (stop === "context_window") {
    return result("context_too_long", messageOf(error) || "the context is too long", null);
  }
  throw new Error(`classify does not apply to a ${stop} stop`);
}

function classifyMessagesSignal(signal: ErrorSignal): FailureClass {
  const message = signal.message ?? "";
  const retryAfter = retryOf(signal);
  if (isQuotaCode(signal.code) || signal.type === "billing_error" || signal.status === 402) {
    return result("quota", message || "the account is out of quota", retryAfter);
  }
  if (signal.status === 400 && /usage limits|spend limit|credit balance/i.test(message)) {
    return result("quota", message, retryAfter);
  }
  if (message.trim().toLowerCase().startsWith("prompt is too long")) {
    return result("context_too_long", message, null);
  }
  if (signal.type === "authentication_error" || signal.code === "invalid_api_key" || signal.status === 401) {
    return result("auth", message || "the API key was rejected", retryAfter);
  }
  if (signal.type === "not_found_error" || signal.code === "model_not_found" || signal.status === 404) {
    return result("model_not_found", message || "the model was not found", retryAfter);
  }
  if (signal.type === "overloaded_error" || signal.status === 529 || signal.status === 503 || signal.status >= 500) {
    return result("overload", message || "the provider is overloaded", retryAfter);
  }
  if (signal.type === "rate_limit_error" || signal.status === 429) {
    return result("rate_limit", message || "the provider rate limit was reached", retryAfter);
  }
  if (signal.status === 403) return result("auth", message || "the API key was rejected", retryAfter);
  if (signal.status === 400 || signal.type === "invalid_request_error") {
    return result("invalid_request", message || "the provider rejected the request", retryAfter);
  }
  return result("network", message || "the provider request failed", retryAfter);
}

function classifyResponsesSignal(signal: ErrorSignal): FailureClass {
  const message = signal.message ?? "";
  const retryAfter = retryOf(signal);
  if (signal.type === "insufficient_quota" || isQuotaCode(signal.code) || signal.status === 402) {
    return result("quota", message || "the account is out of quota", retryAfter);
  }
  if (signal.code === "context_length_exceeded" || /context window|context length|maximum context|prompt is too long/i.test(message)) {
    return result("context_too_long", message, null);
  }
  if (signal.code === "model_not_found" || signal.status === 404 || signal.type === "not_found_error") {
    return result("model_not_found", message || "the model was not found", retryAfter);
  }
  if (signal.code === "invalid_api_key" || signal.type === "authentication_error" || signal.status === 401) {
    return result("auth", message || "the API key was rejected", retryAfter);
  }
  if (
    signal.type === "service_unavailable_error" ||
    signal.type === "overloaded_error" ||
    signal.type === "server_error" ||
    signal.code === "server_is_overloaded" ||
    signal.status === 503 ||
    signal.status >= 500
  ) {
    return result("overload", message || "the provider is overloaded", retryAfter);
  }
  if (signal.type === "rate_limit_error" || signal.code === "slow_down" || signal.status === 429) {
    return result("rate_limit", message || "the provider rate limit was reached", retryAfter);
  }
  if (signal.status === 403) return result("auth", message || "the API key was rejected", retryAfter);
  if (signal.status === 400 || signal.type === "invalid_request_error") {
    return result("invalid_request", message || "the provider rejected the request", retryAfter);
  }
  return result("network", message || "the provider request failed", retryAfter);
}

function isQuotaCode(code: string | undefined): boolean {
  if (code === undefined) return false;
  return code === "enforced_spend_limit_reached" || code === "credit_balance_exhausted" || code.endsWith("spend_limit_exceeded");
}

function readSignal(error: unknown): ErrorSignal | undefined {
  if (error instanceof ProviderError) {
    return errorSignal(error.status ?? 0, { ...error.headers }, error.body);
  }
  if (!isPlainObject(error)) return undefined;
  if (typeof error.status === "number") {
    return errorSignal(error.status, headerRecord(error.headers), "body" in error ? error.body : undefined);
  }
  if ("error" in error && error.error !== undefined) {
    return errorSignal(0, {}, { error: error.error });
  }
  if (typeof error.type === "string" || typeof error.code === "string") {
    return errorSignal(0, {}, error);
  }
  return undefined;
}

function readStop(error: unknown): Stop | undefined {
  if (!isPlainObject(error)) return undefined;
  const stop = error.stop;
  if (typeof stop !== "string" || !isStop(stop)) return undefined;
  return stop;
}

function messageOf(error: unknown): string {
  if (error instanceof ProviderError) return error.message;
  if (!isPlainObject(error)) return "";
  if (typeof error.message === "string") return error.message;
  if (isPlainObject(error.error) && typeof error.error.message === "string") return error.error.message;
  return "";
}

function headerRecord(value: unknown): Record<string, string> {
  if (!isPlainObject(value)) return {};
  const headers: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") headers[key.toLowerCase()] = item;
  }
  return headers;
}

function retryOf(signal: ErrorSignal): number | null {
  const seconds = signal.retryAfterSeconds;
  return seconds !== undefined && Number.isFinite(seconds) ? seconds : null;
}

function network(error: unknown): FailureClass {
  const message = error instanceof Error ? error.message : "the provider request failed";
  return result("network", message, null);
}

function result(failure: Failure, message: string, retryAfterSeconds: number | null): FailureClass {
  return {
    failure,
    action: ACTION[failure],
    retryAfterSeconds,
    message: safeMessage(message) || ACTION[failure],
  };
}

/** One line, with anything that looks like a key removed. */
export function safeMessage(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const redacted = line
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]");
  if (redacted.length <= 500) return redacted;
  return `${redacted.slice(0, 500)}…`;
}
