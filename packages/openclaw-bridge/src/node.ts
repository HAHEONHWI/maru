import { createHash, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  GatewayClient,
  type DeviceIdentity,
  type GatewayClientHostDeps,
} from "@openclaw/gateway-client";
import {
  BRIDGE_CLIENT_CAPS,
  createBridge,
  resolveCloudflareAccessHeaders,
  type Bridge,
  type CloudflareAccessCredentials,
} from "./core.js";

export * from "./core.js";
export type { DeviceIdentity };

export const DEFAULT_OPERATOR_SCOPES = [
  "operator.read",
  "operator.write",
  "operator.approvals",
  // agents.files.set in @openclaw/gateway-protocol requires admin (Memory tab saves).
  "operator.admin",
] as const;

export const BRIDGE_VERSION = "0.1.0";

export function defaultConfigDir(): string {
  return join(homedir(), ".config", "maru");
}

export function publicKeyRawBase64Url(publicKeyPem: string): string {
  const jwk = createPublicKey(publicKeyPem).export({ format: "jwk" });
  if (typeof jwk.x !== "string") throw new Error("not an Ed25519 public key");
  return jwk.x;
}

export function deriveDeviceId(publicKeyPem: string): string {
  return createHash("sha256")
    .update(Buffer.from(publicKeyRawBase64Url(publicKeyPem), "base64url"))
    .digest("hex");
}

export function signDevicePayload(privateKeyPem: string, payload: string): string {
  return sign(null, Buffer.from(payload, "utf8"), privateKeyPem).toString("base64url");
}

export function createDeviceIdentity(): DeviceIdentity {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
  return { deviceId: deriveDeviceId(publicKeyPem), publicKeyPem, privateKeyPem };
}

type TokenRecord = { token: string; scopes: string[]; updatedAtMs: number };
type TokenFile = { version: 1; tokens: Record<string, TokenRecord> };
type IdentityFile = DeviceIdentity & { version: 1; createdAtMs: number };

/** Supplies the device identity and the device-token storage callbacks for one Gateway client. */
export type DeviceStore = {
  identity(): DeviceIdentity;
  readonly hostDeps: GatewayClientHostDeps;
};

export type FileDeviceStore = DeviceStore & { readonly dir: string };

export function createFileDeviceStore(
  dir: string = join(defaultConfigDir(), "openclaw"),
): FileDeviceStore {
  const identityPath = join(dir, "identity.json");
  const tokensPath = join(dir, "device-auth.json");

  const ensureDir = () => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  };

  const writePrivate = (path: string, value: unknown) => {
    ensureDir();
    const tmp = `${path}.${String(process.pid)}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  };

  const readJson = (path: string): unknown => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  };

  let cachedIdentity: DeviceIdentity | null = null;
  const identity = (): DeviceIdentity => {
    if (cachedIdentity) return cachedIdentity;
    const stored = readJson(identityPath) as IdentityFile | null;
    if (stored) {
      if (deriveDeviceId(stored.publicKeyPem) !== stored.deviceId) {
        throw new Error(`device identity at ${identityPath} does not match its public key`);
      }
      cachedIdentity = {
        deviceId: stored.deviceId,
        publicKeyPem: stored.publicKeyPem,
        privateKeyPem: stored.privateKeyPem,
      };
      return cachedIdentity;
    }
    cachedIdentity = createDeviceIdentity();
    const file: IdentityFile = { version: 1, createdAtMs: Date.now(), ...cachedIdentity };
    writePrivate(identityPath, file);
    return cachedIdentity;
  };

  const readTokens = (): TokenFile =>
    (readJson(tokensPath) as TokenFile | null) ?? { version: 1, tokens: {} };
  const key = (deviceId: string, role: string) => `${deviceId}:${role}`;

  const hostDeps: GatewayClientHostDeps = {
    loadOrCreateDeviceIdentity: identity,
    signDevicePayload,
    publicKeyRawBase64UrlFromPem: publicKeyRawBase64Url,
    loadDeviceAuthToken: ({ deviceId, role }) => {
      const record = readTokens().tokens[key(deviceId, role)];
      return record ? { token: record.token, scopes: record.scopes } : null;
    },
    storeDeviceAuthToken: ({ deviceId, role, token, scopes, expectedToken }) => {
      const file = readTokens();
      const current = file.tokens[key(deviceId, role)]?.token ?? null;
      if (expectedToken !== undefined && current !== expectedToken) return;
      file.tokens[key(deviceId, role)] = { token, scopes, updatedAtMs: Date.now() };
      writePrivate(tokensPath, file);
    },
    clearDeviceAuthToken: ({ deviceId, role, expectedToken }) => {
      const file = readTokens();
      const current = file.tokens[key(deviceId, role)];
      if (!current) return;
      if (expectedToken !== undefined && current.token !== expectedToken) return;
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete file.tokens[key(deviceId, role)];
      writePrivate(tokensPath, file);
    },
  };

  return { dir, identity, hostDeps };
}

export type NodeBridgeOptions = {
  url: string;
  token?: string;
  password?: string;
  /** Cloudflare Access service token; sent only on wss:// non-loopback upgrades. */
  cloudflareAccess?: CloudflareAccessCredentials;
  store?: DeviceStore;
  scopes?: readonly string[];
  /** `ui` for an operator app a person watches, `backend` for headless tools. */
  clientMode?: "backend" | "ui";
  clientDisplayName?: string;
};

export function createNodeBridge(opts: NodeBridgeOptions): Bridge {
  const store = opts.store ?? createFileDeviceStore();
  const edgeAuthHeaders = resolveCloudflareAccessHeaders(opts.url, opts.cloudflareAccess);
  return createBridge((sink) => {
    const client = new GatewayClient({
      url: opts.url,
      ...(opts.token ? { token: opts.token } : {}),
      ...(opts.password ? { password: opts.password } : {}),
      ...(edgeAuthHeaders ? { edgeAuthHeaders } : {}),
      clientName: "gateway-client",
      clientDisplayName: opts.clientDisplayName ?? "Maru",
      clientVersion: BRIDGE_VERSION,
      mode: opts.clientMode ?? "backend",
      platform: process.platform,
      role: "operator",
      scopes: [...(opts.scopes ?? DEFAULT_OPERATOR_SCOPES)],
      caps: [...BRIDGE_CLIENT_CAPS],
      deviceIdentity: store.identity(),
      hostDeps: store.hostDeps,
      onHelloOk: (hello) => {
        sink.hello(hello);
      },
      onEvent: (event) => {
        sink.event(event);
      },
      onClose: (code, reason) => {
        sink.close(code, reason);
      },
      onConnectError: (error) => {
        sink.connectError(error);
      },
      onReconnectPaused: (info) => {
        sink.paused(info);
      },
    });
    return {
      start: () => {
        client.start();
      },
      stop: () => client.stopAndWait(),
      request: <T>(method: string, params?: unknown, requestOpts?: { timeoutMs?: number; expectFinal?: boolean }) =>
        client.request<T>(method, params, requestOpts),
    };
  });
}
