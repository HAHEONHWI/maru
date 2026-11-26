import { OAuthError } from "./index.js";

// The public client id of Maru's GitHub OAuth App (device flow enabled, no secret).
// Empty until the owner registers the app; while empty, GitHub keeps the token form.
export const DEFAULT_GITHUB_CLIENT_ID = "";
export const DEFAULT_GITHUB_SCOPE = "repo read:org gist notifications";
export const GITHUB_DEVICE_CODE_URL = "https://github.com/login/device/code";
export const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";

const GITHUB_CLIENT_ID_ENV = "MARU_GITHUB_CLIENT_ID";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const DEFAULT_INTERVAL_SECONDS = 5;
const SLOW_DOWN_SECONDS = 5;
const DEFAULT_DEVICE_EXPIRES_SECONDS = 900;

export type DeviceCode = {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresIn: number;
};

export type DeviceToken = {
  readonly accessToken: string;
  readonly scopes: readonly string[];
  readonly expiresAt?: string;
};

export type DeviceSignInInput = {
  readonly clientId: string;
  readonly fetch: typeof fetch;
  readonly show: (code: DeviceCode) => void | Promise<void>;
  readonly scope?: string;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly deviceCodeUrl?: string;
  readonly tokenUrl?: string;
};

type Started = {
  readonly deviceCode: string;
  readonly code: DeviceCode;
  readonly intervalSeconds: number;
};

export function githubClientId(env: NodeJS.ProcessEnv): string | undefined {
  const override = env[GITHUB_CLIENT_ID_ENV];
  const value = typeof override === "string" && override.length > 0 ? override : DEFAULT_GITHUB_CLIENT_ID;
  return value.length > 0 ? value : undefined;
}

export async function signInGitHubDevice(input: DeviceSignInInput): Promise<DeviceToken> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? wait;
  const started = await startDevice(input);
  await input.show(started.code);
  const deadline = now() + started.code.expiresIn * 1000;
  let intervalSeconds = started.intervalSeconds;
  for (;;) {
    await sleep(intervalSeconds * 1000, input.signal);
    if (now() >= deadline) throw new OAuthError("timeout", "the device code expired");
    const polled = await pollToken(input, started.deviceCode, now);
    if (polled.kind === "token") return polled.token;
    if (polled.kind === "slow_down") intervalSeconds = polled.intervalSeconds ?? intervalSeconds + SLOW_DOWN_SECONDS;
  }
}

async function startDevice(input: DeviceSignInInput): Promise<Started> {
  const body = new URLSearchParams({ client_id: input.clientId, scope: input.scope ?? DEFAULT_GITHUB_SCOPE });
  const value = await postForm(input, input.deviceCodeUrl ?? GITHUB_DEVICE_CODE_URL, body);
  const deviceCode = value.device_code;
  const userCode = value.user_code;
  const verificationUri = value.verification_uri;
  if (typeof deviceCode !== "string" || typeof userCode !== "string" || typeof verificationUri !== "string") {
    throw new OAuthError("client", oauthMessage(value, "GitHub did not issue a device code"));
  }
  if (!verificationUri.startsWith("https://")) throw new OAuthError("redirect", "the verification address is not https");
  return {
    deviceCode,
    code: { userCode, verificationUri, expiresIn: positive(value.expires_in) ?? DEFAULT_DEVICE_EXPIRES_SECONDS },
    intervalSeconds: nonNegative(value.interval) ?? DEFAULT_INTERVAL_SECONDS,
  };
}

type Polled =
  | { readonly kind: "token"; readonly token: DeviceToken }
  | { readonly kind: "pending" }
  | { readonly kind: "slow_down"; readonly intervalSeconds?: number };

async function pollToken(input: DeviceSignInInput, deviceCode: string, now: () => number): Promise<Polled> {
  const body = new URLSearchParams({ client_id: input.clientId, device_code: deviceCode, grant_type: DEVICE_GRANT });
  const value = await postForm(input, input.tokenUrl ?? GITHUB_TOKEN_URL, body);
  const accessToken = value.access_token;
  if (typeof accessToken === "string" && accessToken.length > 0) {
    return { kind: "token", token: deviceToken(accessToken, value, now) };
  }
  const error = value.error;
  if (error === "authorization_pending") return { kind: "pending" };
  if (error === "slow_down") {
    const interval = nonNegative(value.interval);
    return interval === undefined ? { kind: "slow_down" } : { kind: "slow_down", intervalSeconds: interval };
  }
  if (error === "expired_token") throw new OAuthError("timeout", "the device code expired");
  if (error === "access_denied") throw new OAuthError("token", "the sign-in was denied");
  throw new OAuthError("token", oauthMessage(value, "GitHub did not issue a token"));
}

function deviceToken(accessToken: string, value: Record<string, unknown>, now: () => number): DeviceToken {
  const scope = typeof value.scope === "string" ? value.scope : "";
  const expiresIn = positive(value.expires_in);
  return {
    accessToken,
    scopes: scope.split(/[ ,]/).filter((item) => item.length > 0),
    ...(expiresIn === undefined ? {} : { expiresAt: new Date(now() + expiresIn * 1000).toISOString() }),
  };
}

async function postForm(input: DeviceSignInInput, url: string, body: URLSearchParams): Promise<Record<string, unknown>> {
  const response = await input.fetch(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new OAuthError("token", `GitHub answered ${String(response.status)}`);
  }
  if (!isRecord(value)) throw new OAuthError("token", `GitHub answered ${String(response.status)}`);
  return value;
}

function oauthMessage(value: Record<string, unknown>, fallback: string): string {
  const error = value.error;
  return typeof error === "string" && error.length > 0 ? `${fallback} (${error.slice(0, 64)})` : fallback;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new OAuthError("timeout", "the sign-in was cancelled"));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new OAuthError("timeout", "the sign-in was cancelled"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
