import {
  mergeChatStreamMessage,
  readPairingConnectErrorDetails,
} from "@openclaw/gateway-client/browser";
import { GATEWAY_CLIENT_CAPS } from "@openclaw/gateway-protocol/client-info";
import type {
  ApprovalResolveParams,
  ApprovalResolveResult,
  ChatEvent,
  EventFrame,
  HelloOk,
} from "@openclaw/gateway-protocol";
import {
  EDGE_ACCESS_REJECTED,
  isCloudflareAccessRejected,
} from "./cloudflare-access.js";

export {
  EDGE_ACCESS_REJECTED,
  isCloudflareAccessRejected,
  resolveCloudflareAccessHeaders,
  type CloudflareAccessCredentials,
} from "./cloudflare-access.js";

export type TransportSink = {
  hello(hello: HelloOk): void;
  event(event: EventFrame): void;
  close(code: number, reason: string): void;
  connectError(error: Error): void;
  paused(info: { code: number; reason: string; detailCode: string | null }): void;
};

export type TransportRequestOptions = { timeoutMs?: number; expectFinal?: boolean };

export interface GatewayTransport {
  start(): void;
  stop(): Promise<void> | void;
  request<T>(method: string, params?: unknown, opts?: TransportRequestOptions): Promise<T>;
}

export type TransportFactory = (sink: TransportSink) => GatewayTransport;

export type PairingRequest = {
  requestId: string | null;
  deviceId: string | null;
  requestedScopes: readonly string[];
};

/** What the failed connect attempt reported before its socket closed. */
export type ConnectFailure = {
  message: string;
  /** The error's `code`, such as `ENOTFOUND`, `ECONNREFUSED`, or `CERT_HAS_EXPIRED`. */
  code: string | null;
  /** The HTTP status when a proxy or Gateway rejected the WebSocket upgrade. */
  httpStatus: number | null;
};

export type BridgeStatus =
  | { kind: "idle" }
  | { kind: "connecting" }
  | {
      kind: "connected";
      scopes: readonly string[];
      methods: readonly string[];
      serverVersion: string;
    }
  | { kind: "reconnecting"; code: number; reason: string; failure: ConnectFailure | null }
  | { kind: "pairing-required"; pairing: PairingRequest }
  | { kind: "paused"; detailCode: string | null; reason: string }
  | { kind: "stopped" };

export type StatusSignal =
  | { type: "start" }
  | {
      type: "hello";
      scopes: readonly string[];
      methods: readonly string[];
      serverVersion: string;
    }
  | { type: "close"; code: number; reason: string; failure: ConnectFailure | null }
  | { type: "pairing-required"; pairing: PairingRequest }
  | { type: "paused"; detailCode: string | null; reason: string }
  | { type: "stop" };

export function reduceStatus(status: BridgeStatus, signal: StatusSignal): BridgeStatus {
  if (status.kind === "stopped" && signal.type !== "start") return status;
  switch (signal.type) {
    case "start":
      return status.kind === "idle" || status.kind === "stopped" ? { kind: "connecting" } : status;
    case "hello":
      return {
        kind: "connected",
        scopes: signal.scopes,
        methods: signal.methods,
        serverVersion: signal.serverVersion,
      };
    case "close":
      return status.kind === "connected" ||
        status.kind === "connecting" ||
        status.kind === "reconnecting"
        ? { kind: "reconnecting", code: signal.code, reason: signal.reason, failure: signal.failure }
        : status;
    case "pairing-required":
      return { kind: "pairing-required", pairing: signal.pairing };
    case "paused":
      // A pause that follows a pairing-required failure carries less information than the pairing request.
      return status.kind === "pairing-required"
        ? status
        : { kind: "paused", detailCode: signal.detailCode, reason: signal.reason };
    case "stop":
      return { kind: "stopped" };
  }
}

export class PairingRequiredError extends Error {
  readonly requestId: string | null;
  readonly deviceId: string | null;
  readonly requestedScopes: readonly string[];
  constructor(pairing: PairingRequest) {
    super(
      pairing.requestId
        ? `device pairing required: approve request ${pairing.requestId}`
        : "device pairing required",
    );
    this.name = "PairingRequiredError";
    this.requestId = pairing.requestId;
    this.deviceId = pairing.deviceId;
    this.requestedScopes = pairing.requestedScopes;
  }
}

export class BridgePausedError extends Error {
  readonly detailCode: string | null;
  readonly reason: string;
  constructor(detailCode: string | null, reason: string) {
    super(`gateway reconnect paused (${detailCode ?? "unknown"}): ${reason}`);
    this.name = "BridgePausedError";
    this.detailCode = detailCode;
    this.reason = reason;
  }
}

export class BridgeStoppedError extends Error {
  constructor() {
    super("bridge stopped");
    this.name = "BridgeStoppedError";
  }
}

export class ReplyFailedError extends Error {
  readonly kind: "error" | "aborted";
  readonly errorKind: string | null;
  constructor(kind: "error" | "aborted", message: string, errorKind: string | null = null) {
    super(message);
    this.name = "ReplyFailedError";
    this.kind = kind;
    this.errorKind = errorKind;
  }
}

export type ReplyEvent =
  | { type: "status"; phase: string }
  | { type: "text"; text: string; delta: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string; kind: string | null }
  | { type: "aborted"; message: string | null };

export type ReplyStream = AsyncIterable<ReplyEvent> & {
  readonly runId: Promise<string>;
  text(): Promise<string>;
};

// The Gateway sends approval events only to clients that declare the approvals cap.
export const BRIDGE_CLIENT_CAPS = ["chat-only-assistant-text", GATEWAY_CLIENT_CAPS.APPROVALS];

export type ApprovalKind = "exec" | "plugin";
export type ApprovalDecision = ApprovalResolveParams["decision"];

export type PendingApproval = {
  id: string;
  kind: ApprovalKind;
  title: string;
  agentId: string | null;
  sessionKey: string | null;
  detail: string | null;
  target: string | null;
  severity: string | null;
  createdAtMs: number | null;
  expiresAtMs: number | null;
};

export type ApprovalEvent =
  | { type: "requested"; approval: PendingApproval }
  | { type: "resolved"; id: string; kind: ApprovalKind; decision: ApprovalDecision };

export type SendMessageInput = {
  sessionKey: string;
  text: string;
  idempotencyKey?: string;
};

export type ConnectedInfo = { scopes: readonly string[]; serverVersion: string };

export type Bridge = {
  readonly status: BridgeStatus;
  onStatus(listener: (status: BridgeStatus) => void): () => void;
  connect(opts?: { signal?: AbortSignal }): Promise<ConnectedInfo>;
  sendMessage(input: SendMessageInput): Promise<ReplyStream>;
  listApprovals(): Promise<PendingApproval[]>;
  onApproval(listener: (event: ApprovalEvent) => void): () => void;
  resolveApproval(input: {
    id: string;
    kind: ApprovalKind;
    decision: ApprovalDecision;
  }): Promise<{ applied: boolean }>;
  close(): Promise<void>;
  request<T>(method: string, params?: unknown, opts?: TransportRequestOptions): Promise<T>;
  onEvent(listener: (event: EventFrame) => void): () => void;
};

const FAILURE_MESSAGE_LIMIT = 300;

export function describeConnectFailure(error: unknown): ConnectFailure {
  const fields = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const details = (fields.details ?? {}) as { httpStatus?: unknown };
  const message = typeof fields.message === "string" ? fields.message : String(error);
  return {
    message: message.length > FAILURE_MESSAGE_LIMIT ? `${message.slice(0, FAILURE_MESSAGE_LIMIT - 1)}…` : message,
    code: typeof fields.code === "string" ? fields.code : null,
    httpStatus: typeof details.httpStatus === "number" ? details.httpStatus : null,
  };
}

export function createBridge(factory: TransportFactory): Bridge {
  let status: BridgeStatus = { kind: "idle" };
  let lastFailure: ConnectFailure | null = null;
  const statusListeners = new Set<(status: BridgeStatus) => void>();
  const eventListeners = new Set<(event: EventFrame) => void>();
  const activeReplies = new Set<ReplyCollector>();

  const dispatch = (signal: StatusSignal) => {
    const next = reduceStatus(status, signal);
    if (next === status) return;
    status = next;
    for (const listener of statusListeners) listener(status);
  };

  const transport = factory({
    hello: (hello) => {
      lastFailure = null;
      dispatch({
        type: "hello",
        scopes: hello.auth.scopes,
        methods: hello.features.methods,
        serverVersion: hello.server.version,
      });
    },
    event: (event) => {
      for (const listener of eventListeners) listener(event);
    },
    close: (code, reason) => {
      const failure = lastFailure;
      lastFailure = null;
      dispatch({ type: "close", code, reason, failure });
    },
    connectError: (error) => {
      lastFailure = describeConnectFailure(error);
      const pairing = readPairingConnectErrorDetails(
        (error as { details?: unknown }).details,
      );
      if (pairing) {
        dispatch({
          type: "pairing-required",
          pairing: {
            requestId: pairing.requestId ?? null,
            deviceId: pairing.deviceId ?? null,
            requestedScopes: pairing.requestedScopes ?? [],
          },
        });
        return;
      }
      if (isCloudflareAccessRejected(error)) {
        dispatch({
          type: "paused",
          detailCode: EDGE_ACCESS_REJECTED,
          reason: "Cloudflare Access rejected the request.",
        });
      }
    },
    paused: (info) => {
      dispatch({ type: "paused", detailCode: info.detailCode, reason: info.reason });
    },
  });

  const onStatus = (listener: (status: BridgeStatus) => void) => {
    statusListeners.add(listener);
    return () => {
      statusListeners.delete(listener);
    };
  };

  const connect = (opts: { signal?: AbortSignal } = {}) =>
    new Promise<ConnectedInfo>((resolve, reject) => {
      const settle = (current: BridgeStatus): boolean => {
        switch (current.kind) {
          case "connected":
            resolve({ scopes: current.scopes, serverVersion: current.serverVersion });
            return true;
          case "pairing-required":
            reject(new PairingRequiredError(current.pairing));
            return true;
          case "paused":
            reject(new BridgePausedError(current.detailCode, current.reason));
            return true;
          case "stopped":
            reject(new BridgeStoppedError());
            return true;
          default:
            return false;
        }
      };
      const shouldStart = status.kind === "idle" || status.kind === "stopped";
      if (!shouldStart && settle(status)) return;
      const cleanup = () => {
        off();
        opts.signal?.removeEventListener("abort", onAbort);
      };
      const off = onStatus((next) => {
        if (settle(next)) cleanup();
      });
      const onAbort = () => {
        cleanup();
        const reason: unknown = opts.signal?.reason;
        reject(reason instanceof Error ? reason : new Error("connect aborted"));
      };
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      if (shouldStart) {
        dispatch({ type: "start" });
        transport.start();
      }
    });

  const sendMessage = async (input: SendMessageInput): Promise<ReplyStream> => {
    const collector = new ReplyCollector(input.sessionKey);
    const listener = (event: EventFrame) => {
      if (event.event === "chat") collector.push(event.payload);
    };
    eventListeners.add(listener);
    activeReplies.add(collector);
    collector.onSettled(() => {
      eventListeners.delete(listener);
      activeReplies.delete(collector);
    });
    const params: { sessionKey: string; message: string; idempotencyKey: string } = {
      sessionKey: input.sessionKey,
      message: input.text,
      idempotencyKey: input.idempotencyKey ?? globalThis.crypto.randomUUID(),
    };
    try {
      const ack = await transport.request<unknown>("chat.send", params);
      collector.bindRun(readRunId(ack));
    } catch (error) {
      collector.fail(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
    return collector.stream;
  };

  const listApprovals = async (): Promise<PendingApproval[]> => {
    const [exec, plugin] = await Promise.all([
      transport.request<unknown>("exec.approval.list", {}),
      transport.request<unknown>("plugin.approval.list", {}),
    ]);
    return [...parseApprovalList(exec, "exec"), ...parseApprovalList(plugin, "plugin")].sort(
      (a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0),
    );
  };

  const onApproval = (listener: (event: ApprovalEvent) => void) => {
    const forward = (frame: EventFrame) => {
      const event = parseApprovalEvent(frame);
      if (event) listener(event);
    };
    eventListeners.add(forward);
    return () => {
      eventListeners.delete(forward);
    };
  };

  const resolveApproval: Bridge["resolveApproval"] = async ({ id, kind, decision }) => {
    const params: ApprovalResolveParams = { id, kind, decision };
    const result = await transport.request<ApprovalResolveResult>("approval.resolve", params);
    return { applied: result.applied };
  };

  const close = async () => {
    dispatch({ type: "stop" });
    for (const reply of activeReplies) reply.fail(new BridgeStoppedError());
    await transport.stop();
  };

  return {
    get status() {
      return status;
    },
    onStatus,
    connect,
    sendMessage,
    listApprovals,
    onApproval,
    resolveApproval,
    close,
    request: (method, params, opts) => transport.request(method, params, opts),
    onEvent: (listener) => {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRunId(ack: unknown): string | null {
  return isRecord(ack) && typeof ack.runId === "string" && ack.runId ? ack.runId : null;
}

function parseChatEvent(payload: unknown): ChatEvent | null {
  if (
    !isRecord(payload) ||
    typeof payload.runId !== "string" ||
    typeof payload.sessionKey !== "string" ||
    typeof payload.seq !== "number" ||
    typeof payload.state !== "string"
  ) {
    return null;
  }
  return payload as ChatEvent;
}

export function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const { content } = message;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: "text"; text: string } =>
      isRecord(block) && block.type === "text" && typeof block.text === "string",
    )
    .map((block) => block.text)
    .join("");
}

type ReplyState = { lastSeq: number; message: unknown; text: string };

export function reduceReply(
  state: ReplyState,
  event: ChatEvent,
): { state: ReplyState; emit: ReplyEvent | null; terminal: boolean } {
  if (event.seq <= state.lastSeq) return { state, emit: null, terminal: false };
  const base = { ...state, lastSeq: event.seq };
  switch (event.state) {
    case "status":
      return { state: base, emit: { type: "status", phase: event.phase }, terminal: false };
    case "delta": {
      const message = mergeChatStreamMessage(state.message, event);
      const text = message === undefined ? state.text + event.deltaText : messageText(message);
      const delta = text.startsWith(state.text) ? text.slice(state.text.length) : text;
      return {
        state: { lastSeq: event.seq, message, text },
        emit: { type: "text", text, delta },
        terminal: false,
      };
    }
    case "final": {
      const text = event.message === undefined ? state.text : messageText(event.message);
      return {
        state: { lastSeq: event.seq, message: event.message ?? state.message, text },
        emit: { type: "final", text },
        terminal: true,
      };
    }
    case "error":
      return {
        state: base,
        emit: {
          type: "error",
          message: event.errorMessage ?? "assistant run failed",
          kind: event.errorKind ?? null,
        },
        terminal: true,
      };
    case "aborted":
      return {
        state: base,
        emit: { type: "aborted", message: event.errorMessage ?? null },
        terminal: true,
      };
  }
}

const AWAITING_ACK = Symbol("awaiting-ack");

class ReplyCollector {
  private runId: string | null | typeof AWAITING_ACK = AWAITING_ACK;
  private pending: ChatEvent[] = [];
  private state: ReplyState = { lastSeq: -1, message: undefined, text: "" };
  private readonly queue: ReplyEvent[] = [];
  private readonly waiters: ((result: IteratorResult<ReplyEvent>) => void)[] = [];
  private settled = false;
  private failure: Error | null = null;
  private readonly settledListeners: (() => void)[] = [];
  private readonly runIdDeferred = deferred<string>();
  private readonly textDeferred = deferred<string>();
  readonly stream: ReplyStream;

  constructor(private readonly sessionKey: string) {
    this.runIdDeferred.promise.catch(() => undefined);
    this.textDeferred.promise.catch(() => undefined);
    this.stream = {
      runId: this.runIdDeferred.promise,
      text: () => this.textDeferred.promise,
      [Symbol.asyncIterator]: () => ({
        next: () => this.next(),
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      }),
    };
  }

  onSettled(listener: () => void) {
    this.settledListeners.push(listener);
  }

  push(payload: unknown) {
    const event = parseChatEvent(payload);
    if (!event || event.sessionKey !== this.sessionKey || this.settled) return;
    if (this.runId === AWAITING_ACK) {
      this.pending.push(event);
      return;
    }
    if (this.runId === null) this.adoptRun(event.runId);
    if (event.runId === this.runId) this.apply(event);
  }

  bindRun(runId: string | null) {
    if (runId) this.adoptRun(runId);
    else this.runId = null;
    const pending = this.pending;
    this.pending = [];
    for (const event of pending) this.push(event);
  }

  fail(error: Error) {
    if (this.settled) return;
    this.failure = error;
    this.runIdDeferred.reject(error);
    this.textDeferred.reject(error);
    this.settle();
  }

  private adoptRun(runId: string) {
    this.runId = runId;
    this.runIdDeferred.resolve(runId);
  }

  private apply(event: ChatEvent) {
    const result = reduceReply(this.state, event);
    this.state = result.state;
    if (result.emit) this.emit(result.emit);
    if (!result.terminal || !result.emit) return;
    const emitted = result.emit;
    if (emitted.type === "final") this.textDeferred.resolve(emitted.text);
    else if (emitted.type === "error")
      this.textDeferred.reject(new ReplyFailedError("error", emitted.message, emitted.kind));
    else if (emitted.type === "aborted")
      this.textDeferred.reject(new ReplyFailedError("aborted", emitted.message ?? "run aborted"));
    this.settle();
  }

  private emit(event: ReplyEvent) {
    const waiter = this.waiters.shift();
    if (waiter) waiter({ done: false, value: event });
    else this.queue.push(event);
  }

  private settle() {
    this.settled = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter({ done: true, value: undefined });
    }
    for (const listener of this.settledListeners) listener();
  }

  private next(): Promise<IteratorResult<ReplyEvent>> {
    const value = this.queue.shift();
    if (value) return Promise.resolve({ done: false, value });
    if (this.failure) return Promise.reject(this.failure);
    if (this.settled) return Promise.resolve({ done: true, value: undefined });
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function parseApprovalList(result: unknown, kind: ApprovalKind): PendingApproval[] {
  const rows = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.approvals)
      ? result.approvals
      : [];
  return rows.flatMap((row) => parseApprovalRow(row, kind) ?? []);
}

type ApprovalContext = Pick<PendingApproval, "agentId" | "sessionKey" | "detail" | "target" | "severity">;

const readApprovalContext: Record<ApprovalKind, (request: Record<string, unknown>) => ApprovalContext> = {
  exec: (request) => {
    const plan = isRecord(request.systemRunPlan) ? request.systemRunPlan : {};
    return {
      agentId: readString(request, "agentId") ?? readString(plan, "agentId"),
      sessionKey: readString(request, "sessionKey") ?? readString(plan, "sessionKey"),
      detail: readString(request, "warningText"),
      target: readString(request, "cwd") ?? readString(plan, "cwd"),
      severity: null,
    };
  },
  plugin: (request) => {
    const detail = [readString(request, "description"), readString(request, "detail")].filter(
      (text) => text !== null,
    );
    return {
      agentId: readString(request, "agentId"),
      sessionKey: readString(request, "sessionKey"),
      detail: detail.length > 0 ? detail.join("\n\n") : null,
      target: readString(request, "toolName") ?? readString(request, "pluginId"),
      severity: readString(request, "severity"),
    };
  },
};

function parseApprovalRow(row: unknown, kind: ApprovalKind): PendingApproval | null {
  if (!isRecord(row) || typeof row.id !== "string") return null;
  return {
    id: row.id,
    kind,
    title: approvalTitle(row.request, kind),
    ...readApprovalContext[kind](isRecord(row.request) ? row.request : {}),
    createdAtMs: typeof row.createdAtMs === "number" ? row.createdAtMs : null,
    expiresAtMs: typeof row.expiresAtMs === "number" ? row.expiresAtMs : null,
  };
}

const APPROVAL_EVENTS: ReadonlyMap<string, { type: ApprovalEvent["type"]; kind: ApprovalKind }> =
  new Map([
    ["exec.approval.requested", { type: "requested", kind: "exec" }],
    ["exec.approval.resolved", { type: "resolved", kind: "exec" }],
    ["plugin.approval.requested", { type: "requested", kind: "plugin" }],
    ["plugin.approval.resolved", { type: "resolved", kind: "plugin" }],
  ]);

const APPROVAL_DECISIONS: Record<ApprovalDecision, true> = {
  "allow-once": true,
  "allow-always": true,
  deny: true,
};

function isApprovalDecision(value: unknown): value is ApprovalDecision {
  return typeof value === "string" && Object.hasOwn(APPROVAL_DECISIONS, value);
}

function parseApprovalEvent(frame: EventFrame): ApprovalEvent | null {
  const route = APPROVAL_EVENTS.get(frame.event);
  if (!route) return null;
  const { payload } = frame;
  if (route.type === "requested") {
    const approval = parseApprovalRow(payload, route.kind);
    return approval && { type: "requested", approval };
  }
  if (!isRecord(payload) || typeof payload.id !== "string" || !isApprovalDecision(payload.decision)) {
    return null;
  }
  return { type: "resolved", id: payload.id, kind: route.kind, decision: payload.decision };
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function approvalTitle(request: unknown, kind: ApprovalKind): string {
  if (!isRecord(request)) return `${kind} approval`;
  if (kind === "plugin" && typeof request.title === "string") return request.title;
  if (typeof request.command === "string") return request.command;
  const plan = request.systemRunPlan;
  if (isRecord(plan) && typeof plan.commandText === "string") return plan.commandText;
  return `${kind} approval`;
}
