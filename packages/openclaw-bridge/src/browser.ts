import {
  DEFAULT_PREAUTH_HANDSHAKE_TIMEOUT_MS,
  GatewayBrowserDeviceAuthLifecycle,
  GatewayProtocolClient,
  isGatewayProtocolResponseError,
  readConnectErrorDetailCode,
  shouldPauseGatewayReconnect,
  type GatewayBrowserDeviceAuthPlan,
  type GatewayBrowserDeviceIdentity,
  type GatewayBrowserDeviceTokenStore,
} from "@openclaw/gateway-client/browser";
import { PROTOCOL_VERSION } from "@openclaw/gateway-protocol/version";
import { BRIDGE_CLIENT_CAPS, createBridge, type Bridge } from "./core.js";

export * from "./core.js";
export type { GatewayBrowserDeviceIdentity, GatewayBrowserDeviceTokenStore };

export const DEFAULT_OPERATOR_SCOPES = [
  "operator.read",
  "operator.write",
  "operator.approvals",
  // agents.files.set in @openclaw/gateway-protocol requires admin (Memory tab saves).
  "operator.admin",
] as const;

type WebSocketConstructor = new (url: string) => WebSocket;

export type BrowserBridgeOptions = {
  url: string;
  token?: string;
  password?: string;
  loadIdentity: () => Promise<GatewayBrowserDeviceIdentity | null>;
  tokenStore: GatewayBrowserDeviceTokenStore;
  scopes?: readonly string[];
  clientVersion?: string;
  platform?: string;
  clientIdentity?: BrowserClientIdentity;
  WebSocketImpl?: WebSocketConstructor;
};

export type BrowserClientIdentity =
  | { id: "webchat"; mode: "webchat" }
  | { id: "gateway-client"; mode: "backend" };

const NON_RETRYABLE_CONNECT_CODES = new Set(["CONTROL_UI_ORIGIN_NOT_ALLOWED"]);

function toBase64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function generateDeviceKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
}

export async function createWebCryptoDeviceIdentity(
  keyPair: CryptoKeyPair,
): Promise<GatewayBrowserDeviceIdentity> {
  const raw = await crypto.subtle.exportKey("raw", keyPair.publicKey);
  const digest = await crypto.subtle.digest("SHA-256", raw);
  const deviceId = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return {
    deviceId,
    publicKey: toBase64Url(raw),
    sign: async (payload) =>
      toBase64Url(
        await crypto.subtle.sign("Ed25519", keyPair.privateKey, new TextEncoder().encode(payload)),
      ),
  };
}

export function createBrowserBridge(opts: BrowserBridgeOptions): Bridge {
  const WebSocketImpl = opts.WebSocketImpl ?? globalThis.WebSocket;
  const lifecycle = new GatewayBrowserDeviceAuthLifecycle({
    loadIdentity: opts.loadIdentity,
    tokenStore: opts.tokenStore,
  });
  const identity = opts.clientIdentity ?? { id: "webchat", mode: "webchat" };
  const client = {
    id: identity.id,
    mode: identity.mode,
    displayName: "Maru",
    version: opts.clientVersion ?? "0.1.0",
    platform: opts.platform ?? "web",
  };
  const scopes = opts.scopes ?? DEFAULT_OPERATOR_SCOPES;

  return createBridge((sink) => {
    const protocol = new GatewayProtocolClient<GatewayBrowserDeviceAuthPlan>({
      createSocket: (handlers) => {
        const ws = new WebSocketImpl(opts.url);
        ws.onopen = () => {
          handlers.open();
        };
        ws.onmessage = (message: MessageEvent) => {
          handlers.message(typeof message.data === "string" ? message.data : String(message.data));
        };
        ws.onclose = (event: CloseEvent) => {
          handlers.close(event.code, event.reason);
        };
        ws.onerror = () => {
          handlers.error(new Error("gateway websocket error"));
        };
        return {
          isOpen: () => ws.readyState === 1,
          send: (data) => {
            ws.send(data);
          },
          close: (code, reason) => {
            ws.close(code, reason);
          },
        };
      },
      createRequestId: () => crypto.randomUUID(),
      buildConnectPlan: ({ nonce, challengeTs }) =>
        lifecycle.buildPlan({
          client,
          role: "operator",
          defaultScopes: scopes,
          ...(opts.token ? { token: opts.token } : {}),
          ...(opts.password ? { password: opts.password } : {}),
          nonce,
          ...(challengeTs === undefined ? {} : { challengeTs }),
        }),
      buildConnectParams: (plan) => ({
        minProtocol: PROTOCOL_VERSION,
        maxProtocol: PROTOCOL_VERSION,
        client,
        role: plan.role,
        scopes: plan.scopes,
        caps: [...BRIDGE_CLIENT_CAPS],
        ...(plan.auth ? { auth: plan.auth } : {}),
        ...(plan.device ? { device: plan.device } : {}),
      }),
      onConnectHello: (hello, context) => lifecycle.acceptHello(hello, context.plan),
      onHello: (hello) => {
        sink.hello(hello);
      },
      onConnectFailure: async (error, context) => {
        sink.connectError(error);
        if (
          context.plan.selectedAuth.usingStoredDeviceToken &&
          readConnectErrorDetailCode(error.details) === "AUTH_DEVICE_TOKEN_MISMATCH"
        ) {
          await lifecycle.clearStoredToken(context.plan);
        }
        return {
          closeCode: 1008,
          closeReason: "connect failed",
          ...(error.retryAfterMs === undefined ? {} : { reconnectDelayMs: error.retryAfterMs }),
        };
      },
      resolveClose: (context) => {
        const failure = context.connectFailure?.error;
        const details = isGatewayProtocolResponseError(failure) ? failure.details : undefined;
        const detailCode = readConnectErrorDetailCode(details);
        if (
          (detailCode !== null && NON_RETRYABLE_CONNECT_CODES.has(detailCode)) ||
          shouldPauseGatewayReconnect({
            details,
            tokenMismatchIsTerminal: true,
            protocolMismatchIsTerminal: true,
            clientVersionMismatchIsTerminal: true,
          })
        ) {
          sink.paused({
            code: context.code,
            reason: context.reason || (failure?.message ?? ""),
            detailCode,
          });
          return { retry: false, notify: true };
        }
        return {
          retry: true,
          notify: true,
          ...(context.connectFailure?.reconnectDelayMs === undefined
            ? {}
            : { reconnectDelayMs: context.connectFailure.reconnectDelayMs }),
        };
      },
      onClose: (context) => {
        sink.close(context.code, context.reason);
      },
      onEvent: (event) => {
        sink.event(event);
      },
      handshake: { mode: "require-challenge", timeoutMs: DEFAULT_PREAUTH_HANDSHAKE_TIMEOUT_MS },
      reconnect: { initialMs: 1_000, multiplier: 2, maxMs: 30_000 },
    });
    return {
      start: () => {
        protocol.start();
      },
      stop: () => {
        protocol.stop();
      },
      request: <T>(method: string, params?: unknown, requestOpts?: { timeoutMs?: number; expectFinal?: boolean }) =>
        protocol.request<T>(method, params, requestOpts),
    };
  });
}
