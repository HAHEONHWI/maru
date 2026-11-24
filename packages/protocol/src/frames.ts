import { EVENTS, isEventName, type EventData, type EventName } from "./events.js";
import { isMethodName, METHODS, type MethodName, type Params, type Result } from "./methods.js";
import { label, seq, timestamp } from "./model.js";
import {
  at,
  boolean,
  integer,
  isPlainObject,
  nullable,
  object,
  oneOf,
  parse,
  string,
  type Infer,
  type Issue,
  type Parsed,
  type Schema,
} from "./schema.js";

/** Checked once in `hello`; there is no capability negotiation. */
export const PROTOCOL_VERSION = 1;

export const ERROR_CODES = [
  "bad_frame",
  "unknown_method",
  "invalid_params",
  "version_mismatch",
  "hello_required",
  "unauthorized",
  "revoked",
  "not_found",
  "conflict",
  "confirmation_required",
  "forbidden",
  "no_key_source",
  "unavailable",
  "internal",
  "moved",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Where the main device went, as the old main device answers a `hello` after a
 * move (spec 0038). `address` is null when the new main device is reached over ssh.
 */
export const movedTo = object({ name: label, address: nullable(string({ min: 1, max: 2048 })), at: timestamp });
export type MovedTo = Infer<typeof movedTo>;

export const protocolError = object({ code: oneOf(ERROR_CODES), message: string({ max: 2000 }) }, { moved: movedTo });
export type ProtocolError = Infer<typeof protocolError>;

const requestId = integer({ min: 0 });

export const anyObject: Schema<Record<string, unknown>> = {
  check: (value, path, issues) => {
    if (isPlainObject(value)) return true;
    issues.push({ path, message: "must be an object" });
    return false;
  },
};

export const stringRecord: Schema<Record<string, string>> = {
  check: (value, path, issues) => {
    if (!isPlainObject(value)) {
      issues.push({ path, message: "must be an object" });
      return false;
    }
    let ok = true;
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") {
        issues.push({ path: at(path, key), message: "must be a string" });
        ok = false;
      }
    }
    return ok;
  },
};

export type RequestFrame = {
  [M in MethodName]: { readonly id: number; readonly method: M; readonly params: Params<M> };
}[MethodName];

export type ResponseFrame<M extends MethodName = MethodName> =
  | { readonly id: number; readonly ok: true; readonly result: Result<M> }
  | { readonly id: number; readonly ok: false; readonly error: ProtocolError };

export type EventFrame = {
  [E in EventName]: { readonly event: E; readonly seq: number; readonly data: EventData<E> };
}[EventName];

export type ServerFrame =
  | { readonly kind: "event"; readonly frame: EventFrame }
  | { readonly kind: "response"; readonly method: MethodName; readonly frame: ResponseFrame };

export type RequestFailure = {
  readonly ok: false;
  readonly code: "bad_frame" | "unknown_method" | "invalid_params";
  readonly id: number | null;
  readonly issues: readonly Issue[];
};

const requestEnvelope = object({ id: requestId, method: string({ min: 1, max: 100 }), params: anyObject });
const responseEnvelope = object({ id: requestId, ok: boolean }, { result: anyObject, error: protocolError });
const eventEnvelope = object({ event: string({ min: 1, max: 100 }), seq, data: anyObject });

export function parseJson(text: string): Parsed<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return { ok: false, issues: [{ path: "", message: `not JSON: ${String(error)}` }] };
  }
}

export function parseParams<M extends MethodName>(method: M, value: unknown): Parsed<Params<M>> {
  const schema: Schema<unknown> = METHODS[method].params;
  return parse(schema, value) as Parsed<Params<M>>;
}

export function parseResult<M extends MethodName>(method: M, value: unknown): Parsed<Result<M>> {
  const schema: Schema<unknown> = METHODS[method].result;
  return parse(schema, value) as Parsed<Result<M>>;
}

export function parseEventData<E extends EventName>(event: E, value: unknown): Parsed<EventData<E>> {
  const schema: Schema<unknown> = EVENTS[event];
  return parse(schema, value) as Parsed<EventData<E>>;
}

export function parseRequestFrame(value: unknown): { readonly ok: true; readonly value: RequestFrame } | RequestFailure {
  const envelope = parse(requestEnvelope, value);
  if (!envelope.ok) {
    const id = isPlainObject(value) && requestId.check(value.id, "", []) ? (value.id as number) : null;
    return { ok: false, code: "bad_frame", id, issues: envelope.issues };
  }
  const { id, method, params } = envelope.value;
  if (!isMethodName(method)) {
    return { ok: false, code: "unknown_method", id, issues: [{ path: "method", message: `unknown method ${method}` }] };
  }
  const checked = parseParams(method, params);
  if (!checked.ok) {
    return { ok: false, code: "invalid_params", id, issues: prefix("params", checked.issues) };
  }
  return { ok: true, value: { id, method, params: checked.value } as RequestFrame };
}

/**
 * Client side: one server frame. `methodOf` maps a pending request id to the
 * method it called, so the result is checked against that method.
 */
export function parseServerFrame(value: unknown, methodOf: (id: number) => MethodName | undefined): Parsed<ServerFrame> {
  if (isPlainObject(value) && Object.hasOwn(value, "event")) {
    const envelope = parse(eventEnvelope, value);
    if (!envelope.ok) return envelope;
    const { event, seq: eventSeq, data } = envelope.value;
    if (!isEventName(event)) return { ok: false, issues: [{ path: "event", message: `unknown event ${event}` }] };
    const checked = parseEventData(event, data);
    if (!checked.ok) return { ok: false, issues: prefix("data", checked.issues) };
    return { ok: true, value: { kind: "event", frame: { event, seq: eventSeq, data: checked.value } as EventFrame } };
  }

  const envelope = parse(responseEnvelope, value);
  if (!envelope.ok) return envelope;
  const { id, ok, result, error } = envelope.value;
  const method = methodOf(id);
  if (!method) return { ok: false, issues: [{ path: "id", message: `no pending request ${String(id)}` }] };
  if (!ok) {
    if (!error || result !== undefined) {
      return { ok: false, issues: [{ path: "error", message: "a failed response has an error and no result" }] };
    }
    return { ok: true, value: { kind: "response", method, frame: { id, ok, error } } };
  }
  if (error !== undefined || result === undefined) {
    return { ok: false, issues: [{ path: "result", message: "a successful response has a result and no error" }] };
  }
  const checked = parseResult(method, result);
  if (!checked.ok) return { ok: false, issues: prefix("result", checked.issues) };
  return { ok: true, value: { kind: "response", method, frame: { id, ok, result: checked.value } } };
}

function joinPath(field: string, path: string): string {
  if (path === "") return field;
  return path.startsWith("[") ? `${field}${path}` : `${field}.${path}`;
}

function prefix(field: string, issues: readonly Issue[]): Issue[] {
  return issues.map((issue) => ({ ...issue, path: joinPath(field, issue.path) }));
}
