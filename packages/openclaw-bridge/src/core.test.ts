import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { EventFrame, HelloOk } from "@openclaw/gateway-protocol";
import {
  BRIDGE_CLIENT_CAPS,
  BridgePausedError,
  EDGE_ACCESS_REJECTED,
  PairingRequiredError,
  ReplyFailedError,
  createBridge,
  type ApprovalEvent,
  type BridgeStatus,
  type GatewayTransport,
  type ReplyEvent,
  type TransportSink,
} from "./core.js";

type Call = { method: string; params: unknown };

function mockTransport(responses: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  let sink!: TransportSink;
  let started = 0;
  let stopped = 0;
  let onRequest: ((call: Call) => void) | null = null;
  const transport: GatewayTransport = {
    start: () => {
      started += 1;
    },
    stop: () => {
      stopped += 1;
    },
    request: <T>(method: string, params?: unknown) => {
      const call = { method, params };
      calls.push(call);
      onRequest?.(call);
      if (!(method in responses)) return Promise.reject(new Error(`unexpected ${method}`));
      return Promise.resolve(responses[method] as T);
    },
  };
  const bridge = createBridge((s) => {
    sink = s;
    return transport;
  });
  return {
    bridge,
    calls,
    get sink() {
      return sink;
    },
    get started() {
      return started;
    },
    get stopped() {
      return stopped;
    },
    beforeRespond(fn: (call: Call) => void) {
      onRequest = fn;
    },
  };
}

const hello = (scopes: string[] = ["operator.read"]) =>
    ({
    auth: { role: "operator", scopes },
    server: { version: "2026.11.3", connId: "c1" },
    features: { methods: ["chat.send", "sessions.patch"], events: [] },
  }) as unknown as HelloOk;

const chat = (payload: Record<string, unknown>): EventFrame =>
  ({ type: "event", event: "chat", payload });

const run = (seq: number, rest: Record<string, unknown>, runId = "run-1", sessionKey = "agent:jarvis:maru-smoke") =>
  chat({ runId, sessionKey, seq, ...rest });

async function collect(stream: AsyncIterable<ReplyEvent>): Promise<ReplyEvent[]> {
  const events: ReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const pairingError = () =>
  Object.assign(new Error("pairing required"), {
    details: {
      code: "PAIRING_REQUIRED",
      requestId: "req-42",
      deviceId: "dev-1",
      requestedScopes: ["operator.read", "operator.write"],
    },
  });

describe("connect", () => {
  it("starts the transport once and resolves with the negotiated scopes", async () => {
    const t = mockTransport();
    const connecting = t.bridge.connect();
    const second = t.bridge.connect();
    expect(t.bridge.status.kind).toBe("connecting");
    t.sink.hello(hello(["operator.read", "operator.write"]));
    await expect(connecting).resolves.toEqual({
      scopes: ["operator.read", "operator.write"],
      serverVersion: "2026.11.3",
    });
    await expect(second).resolves.toMatchObject({ serverVersion: "2026.11.3" });
    expect(t.started).toBe(1);
  });

  it("reports the methods the Gateway advertised", () => {
    const t = mockTransport();
    void t.bridge.connect();
    t.sink.hello(hello());
    expect(t.bridge.status).toMatchObject({ methods: ["chat.send", "sessions.patch"] });
  });

  it("reports reconnecting on close and connected again on the next hello", () => {
    const t = mockTransport();
    const seen: BridgeStatus["kind"][] = [];
    t.bridge.onStatus((s) => seen.push(s.kind));
    void t.bridge.connect();
    t.sink.hello(hello());
    t.sink.close(1006, "abnormal");
    expect(t.bridge.status).toEqual({
      kind: "reconnecting",
      code: 1006,
      reason: "abnormal",
      failure: null,
    });
    t.sink.hello(hello());
    expect(seen).toEqual(["connecting", "connected", "reconnecting", "connected"]);
  });

  it("says why the socket closed when the connect attempt failed before the handshake", () => {
    const t = mockTransport();
    void t.bridge.connect();
    t.sink.connectError(
      Object.assign(new Error("getaddrinfo ENOTFOUND gateway.example.com"), { code: "ENOTFOUND" }),
    );
    t.sink.close(1006, "");
    expect(t.bridge.status).toEqual({
      kind: "reconnecting",
      code: 1006,
      reason: "",
      failure: {
        message: "getaddrinfo ENOTFOUND gateway.example.com",
        code: "ENOTFOUND",
        httpStatus: null,
      },
    });
  });

  it("keeps the HTTP status of a rejected WebSocket upgrade", () => {
    const t = mockTransport();
    void t.bridge.connect();
    t.sink.connectError(
      Object.assign(new Error("gateway rejected websocket upgrade (HTTP 530)"), {
        code: "UNAVAILABLE",
        details: { reason: "websocket-upgrade-rejected", httpStatus: 530 },
      }),
    );
    t.sink.close(1006, "");
    expect(t.bridge.status).toMatchObject({
      kind: "reconnecting",
      failure: { code: "UNAVAILABLE", httpStatus: 530 },
    });
  });

  it("forgets the last failure once a connection succeeds", () => {
    const t = mockTransport();
    void t.bridge.connect();
    t.sink.connectError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    t.sink.close(1006, "");
    t.sink.hello(hello());
    t.sink.close(1001, "going away");
    expect(t.bridge.status).toMatchObject({ kind: "reconnecting", failure: null });
  });

  it("rejects with the pending pairing request id", async () => {
    const t = mockTransport();
    const connecting = t.bridge.connect();
    t.sink.connectError(pairingError());
    t.sink.paused({ code: 1008, reason: "pairing required", detailCode: "PAIRING_REQUIRED" });
    const error = await connecting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PairingRequiredError);
    expect(error).toMatchObject({
      requestId: "req-42",
      deviceId: "dev-1",
      requestedScopes: ["operator.read", "operator.write"],
    });
    expect(t.bridge.status.kind).toBe("pairing-required");
  });

  it("becomes connected after the owner approves pairing", async () => {
    const t = mockTransport();
    void t.bridge.connect().catch(() => undefined);
    t.sink.connectError(pairingError());
    t.sink.hello(hello());
    expect(t.bridge.status.kind).toBe("connected");
    await expect(t.bridge.connect()).resolves.toMatchObject({ serverVersion: "2026.11.3" });
  });

  it("keeps connecting through non-pairing connect errors and rejects when paused", async () => {
    const t = mockTransport();
    const connecting = t.bridge.connect();
    t.sink.connectError(new Error("socket hang up"));
    expect(t.bridge.status.kind).toBe("connecting");
    t.sink.paused({ code: 1008, reason: "token missing", detailCode: "AUTH_TOKEN_MISSING" });
    const error = await connecting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BridgePausedError);
    expect(error).toMatchObject({ detailCode: "AUTH_TOKEN_MISSING" });
  });

  it("pauses when Cloudflare Access rejects the WebSocket upgrade", async () => {
    const t = mockTransport();
    const connecting = t.bridge.connect();
    t.sink.connectError(
      Object.assign(new Error("upgrade rejected"), {
        details: {
          reason: "websocket-upgrade-rejected",
          httpStatus: 302,
          location: "https://example.cloudflareaccess.com/cdn-cgi/access/login",
        },
      }),
    );
    const error = await connecting.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BridgePausedError);
    expect(error).toMatchObject({ detailCode: EDGE_ACCESS_REJECTED });
    expect(t.bridge.status).toMatchObject({
      kind: "paused",
      detailCode: EDGE_ACCESS_REJECTED,
    });
  });

  it("rejects when aborted", async () => {
    const t = mockTransport();
    const controller = new AbortController();
    const connecting = t.bridge.connect({ signal: controller.signal });
    controller.abort(new Error("gave up"));
    await expect(connecting).rejects.toThrow("gave up");
  });

  it("stops the transport on close and ignores later transport signals", async () => {
    const t = mockTransport();
    void t.bridge.connect().catch(() => undefined);
    await t.bridge.close();
    t.sink.hello(hello());
    expect(t.stopped).toBe(1);
    expect(t.bridge.status.kind).toBe("stopped");
  });
});

describe("sendMessage", () => {
  it("sends chat.send with the session, text, and idempotency key", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1", status: "started" } });
    const reply = await t.bridge.sendMessage({
      sessionKey: "agent:jarvis:maru-smoke",
      text: "ping",
      idempotencyKey: "idem-1",
    });
    expect(t.calls).toEqual([
      {
        method: "chat.send",
        params: { sessionKey: "agent:jarvis:maru-smoke", message: "ping", idempotencyKey: "idem-1" },
      },
    ]);
    await expect(reply.runId).resolves.toBe("run-1");
  });

  it("generates a fresh idempotency key when none is given", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "a" });
    await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "b" });
    const keys = t.calls.map((c) => (c.params as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it("streams accumulated text across snapshot, append, and replace, then final", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(1, { state: "status", phase: "starting_model" }));
    t.sink.event(
      run(2, {
        state: "delta",
        deltaText: "Hel",
        message: { role: "assistant", content: [{ type: "text", text: "Hel" }] },
      }),
    );
    t.sink.event(run(3, { state: "delta", deltaText: "lo" }));
    t.sink.event(run(4, { state: "delta", deltaText: "Hi there", replace: true }));
    t.sink.event(run(5, { state: "delta", deltaText: "!" }));
    t.sink.event(
      run(6, {
        state: "final",
        message: { role: "assistant", content: [{ type: "text", text: "Hi there!" }] },
      }),
    );
    expect(await collect(reply)).toEqual([
      { type: "status", phase: "starting_model" },
      { type: "text", text: "Hel", delta: "Hel" },
      { type: "text", text: "Hello", delta: "lo" },
      { type: "text", text: "Hi there", delta: "Hi there" },
      { type: "text", text: "Hi there!", delta: "!" },
      { type: "final", text: "Hi there!" },
    ]);
    await expect(reply.text()).resolves.toBe("Hi there!");
  });

  it("keeps events that arrive before the chat.send acknowledgement", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    t.beforeRespond(() => {
      t.sink.event(run(1, { state: "delta", deltaText: "early", message: { role: "assistant", content: "early" } }));
    });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(2, { state: "final" }));
    await expect(reply.text()).resolves.toBe("early");
  });

  it("ignores other sessions, other runs, non-chat events, and replayed sequence numbers", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(1, { state: "delta", deltaText: "A", message: { content: "A" } }));
    t.sink.event(run(1, { state: "delta", deltaText: "A", message: { content: "A" } }));
    t.sink.event(run(2, { state: "delta", deltaText: "X" }, "run-other"));
    t.sink.event(run(2, { state: "delta", deltaText: "Y" }, "run-1", "agent:jarvis:main"));
    t.sink.event({ type: "event", event: "agent", payload: { runId: "run-1", seq: 2 } });
    t.sink.event(run(2, { state: "delta", deltaText: "B" }));
    t.sink.event(run(3, { state: "final" }));
    await expect(reply.text()).resolves.toBe("AB");
  });

  it("adopts the first run seen on the session when the ack has no run id", async () => {
    const t = mockTransport({ "chat.send": { status: "started" } });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(1, { state: "delta", deltaText: "ok", message: { content: "ok" } }, "run-9"));
    t.sink.event(run(2, { state: "final" }, "run-9"));
    await expect(reply.runId).resolves.toBe("run-9");
    await expect(reply.text()).resolves.toBe("ok");
  });

  it("ends the stream on error and rejects text()", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(1, { state: "error", errorMessage: "rate limited", errorKind: "rate_limit" }));
    t.sink.event(run(2, { state: "delta", deltaText: "late" }));
    expect(await collect(reply)).toEqual([{ type: "error", message: "rate limited", kind: "rate_limit" }]);
    const error = await reply.text().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReplyFailedError);
    expect(error).toMatchObject({ kind: "error", errorKind: "rate_limit" });
  });

  it("ends the stream on abort", async () => {
    const t = mockTransport({ "chat.send": { runId: "run-1" } });
    const reply = await t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" });
    t.sink.event(run(1, { state: "aborted" }));
    expect(await collect(reply)).toEqual([{ type: "aborted", message: null }]);
    await expect(reply.text()).rejects.toMatchObject({ kind: "aborted" });
  });

  it("propagates a rejected chat.send", async () => {
    const t = mockTransport();
    await expect(
      t.bridge.sendMessage({ sessionKey: "agent:jarvis:maru-smoke", text: "hi" }),
    ).rejects.toThrow("unexpected chat.send");
  });
});

describe("approvals", () => {
  it("lists exec and plugin approvals oldest first with readable titles", async () => {
    const t = mockTransport({
      "exec.approval.list": [
        { id: "e1", request: { command: "rm -rf build" }, createdAtMs: 20, expiresAtMs: 99 },
        { id: "e2", request: { systemRunPlan: { commandText: "git push" } }, createdAtMs: 5, expiresAtMs: 50 },
      ],
      "plugin.approval.list": [
        { id: "p1", request: { title: "Send email to team", description: "…" }, createdAtMs: 10, expiresAtMs: 60 },
      ],
    });
    expect(
      (await t.bridge.listApprovals()).map(({ id, kind, title, createdAtMs, expiresAtMs }) => ({
        id,
        kind,
        title,
        createdAtMs,
        expiresAtMs,
      })),
    ).toEqual([
      { id: "e2", kind: "exec", title: "git push", createdAtMs: 5, expiresAtMs: 50 },
      { id: "p1", kind: "plugin", title: "Send email to team", createdAtMs: 10, expiresAtMs: 60 },
      { id: "e1", kind: "exec", title: "rm -rf build", createdAtMs: 20, expiresAtMs: 99 },
    ]);
  });

  it("lists who asked, the target, and the detail of each approval", async () => {
    const t = mockTransport({
      "exec.approval.list": [{ id: "e1", request: execRequest, createdAtMs: 1, expiresAtMs: 2 }],
      "plugin.approval.list": [{ id: "p1", request: pluginRequest, createdAtMs: 3, expiresAtMs: 4 }],
    });
    expect(await t.bridge.listApprovals()).toEqual([execApproval, pluginApproval]);
  });

  it("returns an empty list when nothing is pending", async () => {
    const t = mockTransport({ "exec.approval.list": [], "plugin.approval.list": [] });
    expect(await t.bridge.listApprovals()).toEqual([]);
  });

  it("resolves one approval through approval.resolve", async () => {
    const t = mockTransport({ "approval.resolve": { applied: true, approval: {} } });
    await expect(
      t.bridge.resolveApproval({ id: "p1", kind: "plugin", decision: "deny" }),
    ).resolves.toEqual({ applied: true });
    expect(t.calls).toEqual([
      { method: "approval.resolve", params: { id: "p1", kind: "plugin", decision: "deny" } },
    ]);
  });
});

describe("raw gateway access", () => {
  it("forwards any method and its params to the gateway", async () => {
    const t = mockTransport({ "sessions.list": { sessions: [{ key: "agent:a:main" }] } });
    await expect(t.bridge.request("sessions.list", { limit: 5 })).resolves.toEqual({
      sessions: [{ key: "agent:a:main" }],
    });
    expect(t.calls).toEqual([{ method: "sessions.list", params: { limit: 5 } }]);
  });

  it("delivers every event frame until the listener unsubscribes", () => {
    const t = mockTransport();
    const seen: string[] = [];
    const off = t.bridge.onEvent((event) => seen.push(event.event));
    t.sink.event({ type: "event", event: "sessions.changed", payload: {} });
    t.sink.event(run(1, { state: "status", phase: "starting_model" }));
    off();
    t.sink.event({ type: "event", event: "tick", payload: {} });
    expect(seen).toEqual(["sessions.changed", "chat"]);
  });
});

const execRequest = {
  command: "npm test",
  commandArgv: ["npm", "test"],
  env: { TEST_SECRET: "synthetic-value" },
  cwd: "/tmp/project",
  host: "gateway",
  warningText: "Runs outside the workspace allowlist",
  systemRunPlan: {
    commandText: "npm test",
    cwd: "/tmp/plan",
    agentId: "test-agent",
    sessionKey: "agent:test-agent:main",
  },
};

const execApproval = {
  id: "e1",
  kind: "exec",
  title: "npm test",
  agentId: "test-agent",
  sessionKey: "agent:test-agent:main",
  detail: "Runs outside the workspace allowlist",
  target: "/tmp/project",
  severity: null,
  createdAtMs: 1,
  expiresAtMs: 2,
};

const pluginRequest = {
  pluginId: "test-plugin",
  title: "Send a message",
  description: "Posts to the test channel",
  detail: "Hello from the test",
  severity: "high",
  toolName: "message_send",
  agentId: "test-agent",
  sessionKey: "agent:test-agent:main",
};

const pluginApproval = {
  id: "p1",
  kind: "plugin",
  title: "Send a message",
  agentId: "test-agent",
  sessionKey: "agent:test-agent:main",
  detail: "Posts to the test channel\n\nHello from the test",
  target: "message_send",
  severity: "high",
  createdAtMs: 3,
  expiresAtMs: 4,
};

const frame = (event: string, payload: unknown): EventFrame => ({ type: "event", event, payload });

describe("onApproval", () => {
  it("emits requested exec and plugin approvals without the request env", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    t.bridge.onApproval((event) => events.push(event));
    t.sink.event(
      frame("exec.approval.requested", { id: "e1", request: execRequest, createdAtMs: 1, expiresAtMs: 2 }),
    );
    t.sink.event(
      frame("plugin.approval.requested", {
        approvalKind: "plugin",
        id: "p1",
        request: pluginRequest,
        createdAtMs: 3,
        expiresAtMs: 4,
      }),
    );
    expect(events).toEqual([
      { type: "requested", approval: execApproval },
      { type: "requested", approval: pluginApproval },
    ]);
    expect(JSON.stringify(events)).not.toContain("synthetic-value");
  });

  it("falls back to the run plan for the session and working directory", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    t.bridge.onApproval((event) => events.push(event));
    t.sink.event(
      frame("exec.approval.requested", {
        id: "e2",
        request: { systemRunPlan: execRequest.systemRunPlan },
        createdAtMs: 1,
        expiresAtMs: 2,
      }),
    );
    expect(events).toEqual([
      {
        type: "requested",
        approval: {
          ...execApproval,
          id: "e2",
          detail: null,
          target: "/tmp/plan",
        },
      },
    ]);
  });

  it("emits resolved decisions with the approval kind", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    t.bridge.onApproval((event) => events.push(event));
    const resolved = { resolvedBy: "test-client", ts: 5, request: {} };
    t.sink.event(frame("exec.approval.resolved", { id: "e1", decision: "allow-once", ...resolved }));
    t.sink.event(frame("plugin.approval.resolved", { id: "p1", decision: "deny", ...resolved }));
    expect(events).toEqual([
      { type: "resolved", id: "e1", kind: "exec", decision: "allow-once" },
      { type: "resolved", id: "p1", kind: "plugin", decision: "deny" },
    ]);
  });

  it("ignores malformed payloads and unrelated events", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    t.bridge.onApproval((event) => events.push(event));
    t.sink.event(frame("exec.approval.requested", { request: execRequest }));
    t.sink.event(frame("plugin.approval.requested", null));
    t.sink.event(frame("exec.approval.resolved", { id: "e1", decision: "maybe" }));
    t.sink.event(frame("plugin.approval.resolved", { decision: "deny" }));
    t.sink.event(frame("chat", { id: "e1", decision: "deny" }));
    t.sink.event(frame("constructor", { id: "e1", decision: "deny" }));
    expect(events).toEqual([]);
  });

  it("stops delivering after unsubscribe", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    const off = t.bridge.onApproval((event) => events.push(event));
    off();
    t.sink.event(frame("exec.approval.resolved", { id: "e1", decision: "deny" }));
    expect(events).toEqual([]);
  });
});

describe("recorded Gateway 2026.11.3 approval frames", () => {
  const recorded = JSON.parse(
    readFileSync(new URL("./fixtures/plugin-approval-gateway-2026.11.3.json", import.meta.url), "utf8"),
  ) as { event: string; payload: unknown }[];

  it("declares the approvals cap the Gateway requires before it sends approval events", () => {
    expect(BRIDGE_CLIENT_CAPS).toContain("approvals");
  });

  it("turns a live plugin request and its denial into requested and resolved events", () => {
    const t = mockTransport();
    const events: ApprovalEvent[] = [];
    t.bridge.onApproval((event) => events.push(event));
    for (const { event, payload } of recorded) t.sink.event(frame(event, payload));
    expect(events).toMatchObject([
      {
        type: "requested",
        approval: {
          id: "plugin:a2fafb3b-6215-4382-8c1d-1bfaee200ae3",
          kind: "plugin",
          title: "Delete /tmp/maru-test-approvals-fixture",
          agentId: "jarvis",
          sessionKey: "agent:jarvis:maru-test-approvals",
          severity: "critical",
          createdAtMs: 1794731685133,
          expiresAtMs: 1794732285133,
        },
      },
      { type: "resolved", id: "plugin:a2fafb3b-6215-4382-8c1d-1bfaee200ae3", kind: "plugin", decision: "deny" },
    ]);
    expect(events).toHaveLength(2);
  });
});
