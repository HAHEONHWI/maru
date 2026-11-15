# @chaeyn/maru-openclaw-bridge

Typed bridge from Maru clients to the OpenClaw Gateway. It wraps the published
`@openclaw/gateway-client` package and exposes these operations:

- connect, with the client's built-in reconnect backoff (1 s to 30 s)
- device pairing and device-token auth
- send a message to a session
- stream the assistant reply
- list pending approvals, watch approval events, and resolve one
- call any other Gateway method (`request`) and observe raw event frames (`onEvent`)

The bridge pins `@openclaw/gateway-client` and `@openclaw/gateway-protocol` to
the exact version recorded in [`docs/openclaw-compat.md`](../../docs/openclaw-compat.md).
Upgrade them together with the Gateway.

## Entry points

| Import | Use it from | Transport |
| --- | --- | --- |
| `@chaeyn/maru-openclaw-bridge` | Node (Electron main, home-server services, CLIs) | `GatewayClient` with a file-backed device store |
| `@chaeyn/maru-openclaw-bridge/browser` | Browsers and renderers | `GatewayProtocolClient` with a WebSocket and WebCrypto identity |
| `@chaeyn/maru-openclaw-bridge/core` | Tests and custom transports | Any `TransportFactory` |

All three return the same `Bridge` API.

## Node usage

```ts
import { createNodeBridge, PairingRequiredError } from "@chaeyn/maru-openclaw-bridge";

const bridge = createNodeBridge({
  url: "ws://127.0.0.1:18789",
  token: process.env.OPENCLAW_GATEWAY_TOKEN,
});

bridge.onStatus((status) => console.log(status.kind));

try {
  await bridge.connect();
} catch (error) {
  if (error instanceof PairingRequiredError) {
    console.log(`Approve on the Gateway host: openclaw devices approve ${error.requestId}`);
  }
  throw error;
}

const reply = await bridge.sendMessage({ sessionKey: "agent:jarvis:maru", text: "hello" });
for await (const event of reply) {
  if (event.type === "text") process.stdout.write(event.delta);
}

const approvals = await bridge.listApprovals();
if (approvals[0]) {
  await bridge.resolveApproval({ id: approvals[0].id, kind: approvals[0].kind, decision: "deny" });
}

const stopWatching = bridge.onApproval((event) => {
  if (event.type === "requested") console.log(event.approval.agentId, event.approval.title);
  else console.log(event.id, event.decision);
});

await bridge.close();
```

`reply.text()` resolves with the final text. It rejects with `ReplyFailedError` when the run errors or is aborted.

### Approvals

`listApprovals()` and `onApproval()` return the same `PendingApproval` shape for exec and plugin
approvals: `title` (the exact command text for exec), `agentId`, `sessionKey`, `detail`, `target`
(working directory for exec, tool or plugin for plugin), `severity`, `createdAtMs`, and `expiresAtMs`.
The exec request `env` is never copied out. `onApproval()` emits `requested` with the approval and
`resolved` with `id`, `kind`, and `decision`. The Gateway sends no event when an exec or plugin
approval expires, so clients drop it at `expiresAtMs`.

The Gateway sends approval events only to clients that declare the `approvals` cap, so both
transports connect with `BRIDGE_CLIENT_CAPS`. A client without the cap still lists approvals but
never receives `requested` or `resolved` events.

### Status

`bridge.status` is one of these `kind` values:

| Kind | Meaning |
| --- | --- |
| `idle` | `connect()` was never called. |
| `connecting` | First handshake in progress. |
| `connected` | Handshake done. Carries the granted `scopes` and the Gateway `serverVersion`. |
| `reconnecting` | The socket closed. The client retries with backoff. |
| `pairing-required` | The Gateway created a pairing request that the owner must approve. Carries `requestId`. |
| `paused` | The client stopped retrying, for example because auth is missing or wrong. Carries `detailCode`. |
| `stopped` | `close()` was called. |

## Browser usage

```ts
import {
  createBrowserBridge,
  createWebCryptoDeviceIdentity,
  generateDeviceKeyPair,
} from "@chaeyn/maru-openclaw-bridge/browser";

const keyPair = await loadKeyPairFromIndexedDb() ?? await generateDeviceKeyPair();
const bridge = createBrowserBridge({
  url: "wss://gateway.example.com",
  loadIdentity: () => createWebCryptoDeviceIdentity(keyPair),
  tokenStore: myIndexedDbTokenStore,
});
```

The host owns persistence. Store the non-extractable `CryptoKeyPair` and the
issued device token in IndexedDB. Do not use `localStorage`.

Browsers always send an `Origin` header. The Gateway accepts it only when the
origin is allowed by `gateway.publicOrigin` or `gateway.controlUi.allowedOrigins`.
Otherwise the bridge pauses with `CONTROL_UI_ORIGIN_NOT_ALLOWED`.

## Pairing and credentials

The first connect needs the Gateway's shared credential. The bridge reads it only from
options. The smoke CLI reads it from the `OPENCLAW_GATEWAY_TOKEN` or `OPENCLAW_GATEWAY_PASSWORD`
environment variable.

1. The bridge creates an Ed25519 device identity and signs the Gateway's `connect.challenge`.
2. If the Gateway needs owner approval, `connect()` rejects with `PairingRequiredError`, which carries `requestId`.
3. The owner approves that exact request on the Gateway host:

   ```bash
   openclaw devices list
   openclaw devices approve <requestId>
   ```

4. On the next connect, the Gateway issues a device token. The bridge stores it and uses it for later connections.

The Node store keeps the identity and device tokens under `~/.config/maru/openclaw/`:

| File | Contents | Mode |
| --- | --- | --- |
| `identity.json` | Ed25519 key pair and the derived device id | `0600` |
| `device-auth.json` | Issued device tokens, keyed by device id and role | `0600` |

The directory is `0700`. Writes are atomic: the store writes a temporary file and renames it.
None of these files belong in a repository.

The bridge requests `operator.read`, `operator.write`, `operator.approvals`, and `operator.admin` by default. Pass `scopes` to request a smaller set (desktop falls back to previously approved scopes when a scope upgrade is pending).

## Smoke test

The smoke CLI sends `ping from maru-bridge smoke test` to a dedicated session and prints the
streamed reply. It refuses `agent:<id>:main` session keys.

```bash
npm ci
OPENCLAW_GATEWAY_TOKEN=... npm run smoke -w packages/openclaw-bridge
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `MARU_GATEWAY_URL` | `ws://127.0.0.1:18789` | Gateway WebSocket URL |
| `OPENCLAW_GATEWAY_TOKEN` | unset | Shared Gateway token for bootstrap pairing |
| `OPENCLAW_GATEWAY_PASSWORD` | unset | Shared Gateway password, used instead of the token |
| `MARU_SMOKE_SESSION` | `agent:jarvis:maru-smoke` | Target session key |
| `MARU_CONFIG_DIR` | `~/.config/maru` | Parent of the `openclaw/` device store |
| `MARU_SMOKE_TRANSPORT` | `node` | Set to `browser` to drive the browser entry from Node 24 |

| Exit code | Meaning |
| --- | --- |
| `0` | Final reply received |
| `1` | Run failed or connect failed |
| `2` | Pairing required. The CLI prints the request id and the approve command. |
| `3` | Reconnect paused, for example because shared auth is missing |
| `4` | No final reply within 180 seconds |

## Checks

The package is an npm workspace member. Install from the repository root, where the
root lockfile owns dependency resolution. Pin new dependencies with `--save-exact`.

```bash
npm ci
npm run typecheck -w packages/openclaw-bridge
npm run lint -w packages/openclaw-bridge
npm test -w packages/openclaw-bridge
npm run build -w packages/openclaw-bridge
```
