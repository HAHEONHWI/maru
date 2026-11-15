import { createPrivateKey } from "node:crypto";
import { join } from "node:path";
import { createBrowserBridge, createWebCryptoDeviceIdentity } from "../browser.js";
import {
  BridgePausedError,
  PairingRequiredError,
  createFileDeviceStore,
  createNodeBridge,
  defaultConfigDir,
  publicKeyRawBase64Url,
  type Bridge,
  type FileDeviceStore,
} from "../node.js";

const SMOKE_MESSAGE = "ping from maru-bridge smoke test";
const TIMEOUT_MS = 180_000;
const SHARED_AUTH_CODES = new Set([
  "AUTH_REQUIRED",
  "AUTH_TOKEN_MISSING",
  "AUTH_PASSWORD_MISSING",
  "AUTH_TOKEN_MISMATCH",
  "AUTH_PASSWORD_MISMATCH",
]);

type SmokeConfig = {
  url: string;
  token: string | undefined;
  password: string | undefined;
  sessionKey: string;
  configDir: string;
  transport: "node" | "browser";
};

function readConfig(env: NodeJS.ProcessEnv): SmokeConfig {
  const sessionKey = env.MARU_SMOKE_SESSION?.trim() || "agent:jarvis:maru-smoke";
  if (!/^agent:[^:]+:.+$/.test(sessionKey)) {
    throw new Error(`MARU_SMOKE_SESSION must look like agent:<agentId>:<name>, got ${sessionKey}`);
  }
  if (/^agent:[^:]+:main$/.test(sessionKey)) {
    throw new Error(`refusing to send the smoke message to the main session ${sessionKey}`);
  }
  return {
    url: env.MARU_GATEWAY_URL?.trim() || "ws://127.0.0.1:18789",
    token: env.OPENCLAW_GATEWAY_TOKEN?.trim() || undefined,
    password: env.OPENCLAW_GATEWAY_PASSWORD?.trim() || undefined,
    sessionKey,
    configDir: env.MARU_CONFIG_DIR?.trim() || defaultConfigDir(),
    transport: env.MARU_SMOKE_TRANSPORT === "browser" ? "browser" : "node",
  };
}

async function runSmoke(bridge: Bridge, config: SmokeConfig): Promise<number> {
  bridge.onStatus((status) => {
    console.error(`[status] ${status.kind}`);
  });
  const info = await bridge.connect();
  console.error(`[connected] gateway ${info.serverVersion}, scopes ${info.scopes.join(" ")}`);
  const reply = await bridge.sendMessage({ sessionKey: config.sessionKey, text: SMOKE_MESSAGE });
  console.error(`[sent] session ${config.sessionKey}, run ${await reply.runId}`);
  for await (const event of reply) {
    switch (event.type) {
      case "status":
        console.error(`[run] ${event.phase}`);
        break;
      case "text":
        process.stdout.write(event.delta);
        break;
      case "final":
        process.stdout.write("\n");
        console.error(`[final] ${String(event.text.length)} chars`);
        console.log(event.text);
        return 0;
      case "error":
        console.error(`[error] ${event.kind ?? "unknown"}: ${event.message}`);
        return 1;
      case "aborted":
        console.error(`[aborted] ${event.message ?? ""}`);
        return 1;
    }
  }
  console.error("[error] reply stream ended without a final event");
  return 1;
}

function reportFailure(error: unknown, deviceId: string): number {
  if (error instanceof PairingRequiredError) {
    console.error("[pairing-required] the Gateway owner must approve this device.");
    console.error(`  requestId:       ${error.requestId ?? "(not reported)"}`);
    console.error(`  deviceId:        ${error.deviceId ?? deviceId}`);
    console.error(`  requested scopes: ${error.requestedScopes.join(" ") || "(not reported)"}`);
    console.error("  On the Gateway host, review and approve that exact request:");
    console.error("    openclaw devices list");
    console.error(`    openclaw devices approve ${error.requestId ?? "<requestId>"}`);
    console.error("  Then rerun the smoke test.");
    return 2;
  }
  if (error instanceof BridgePausedError) {
    console.error(`[paused] ${error.message}`);
    if (error.detailCode && SHARED_AUTH_CODES.has(error.detailCode)) {
      console.error(
        "  First connect needs the shared Gateway credential for bootstrap pairing.",
      );
      console.error(
        "  Export OPENCLAW_GATEWAY_TOKEN (or OPENCLAW_GATEWAY_PASSWORD) and rerun; the issued device token is stored afterwards.",
      );
    }
    return 3;
  }
  console.error(`[failed] ${error instanceof Error ? error.message : String(error)}`);
  return 1;
}

function createBrowserBridgeFromStore(
  url: string,
  store: FileDeviceStore,
  credentials: { token?: string; password?: string },
): Bridge {
  const identity = store.identity();
  const { hostDeps } = store;
  return createBrowserBridge({
    url,
    ...credentials,
    platform: process.platform,
    clientIdentity: { id: "gateway-client", mode: "backend" },
    WebSocketImpl: WebSocket,
    loadIdentity: async () => {
      const der = createPrivateKey(identity.privateKeyPem).export({ type: "pkcs8", format: "der" });
      const privateKey = await crypto.subtle.importKey("pkcs8", der, "Ed25519", false, ["sign"]);
      const publicKey = await crypto.subtle.importKey(
        "raw",
        Buffer.from(publicKeyRawBase64Url(identity.publicKeyPem), "base64url"),
        "Ed25519",
        true,
        ["verify"],
      );
      return createWebCryptoDeviceIdentity({ privateKey, publicKey });
    },
    tokenStore: {
      load: ({ deviceId, role }) => {
        const record = hostDeps.loadDeviceAuthToken?.({ deviceId, role });
        return record && !(record instanceof Promise) && record.token
          ? { token: record.token, scopes: record.scopes ?? [] }
          : null;
      },
      store: ({ deviceId, role, token, scopes }) => {
        hostDeps.storeDeviceAuthToken?.({ deviceId, role, token, scopes });
      },
      clear: ({ deviceId, role }) => {
        hostDeps.clearDeviceAuthToken?.({ deviceId, role });
      },
    },
  });
}

async function main(): Promise<number> {
  const config = readConfig(process.env);
  const store = createFileDeviceStore(join(config.configDir, "openclaw"));
  const deviceId = store.identity().deviceId;
  console.error(`[device] ${deviceId} (store ${store.dir})`);
  const credentials = {
    ...(config.token ? { token: config.token } : {}),
    ...(config.password ? { password: config.password } : {}),
  };
  console.error(`[transport] ${config.transport}`);
  const bridge =
    config.transport === "browser"
      ? createBrowserBridgeFromStore(config.url, store, credentials)
      : createNodeBridge({ url: config.url, store, ...credentials });
  const timeout = setTimeout(() => {
    console.error(`[timeout] no final reply within ${String(TIMEOUT_MS / 1000)}s`);
    process.exit(4);
  }, TIMEOUT_MS);
  try {
    return await runSmoke(bridge, config);
  } catch (error) {
    return reportFailure(error, deviceId);
  } finally {
    clearTimeout(timeout);
    await bridge.close();
  }
}

process.exitCode = await main();
