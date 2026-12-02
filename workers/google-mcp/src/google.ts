import { SCOPES, redactText, type Product } from "../../../catalog/google/server/tools.mjs";
import { GOOGLE_SKEW_MS, type GatewayEnv } from "./env.js";

export type GoogleProps = {
  readonly product: Product;
  readonly email: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
};

export class GoogleAuthError extends Error {
  readonly kind: "invalid_grant" | "temporary";

  constructor(kind: GoogleAuthError["kind"], message: string) {
    super(message);
    this.name = "GoogleAuthError";
    this.kind = kind;
  }
}

export class GoogleApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
  }
}

export function isProps(value: unknown): value is GoogleProps {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.product === "gmail" || record.product === "calendar" || record.product === "drive") &&
    typeof record.email === "string" &&
    typeof record.accessToken === "string" &&
    record.accessToken.length > 0 &&
    typeof record.refreshToken === "string" &&
    record.refreshToken.length > 0 &&
    typeof record.expiresAt === "number"
  );
}

export function googleAuthorizeUrl(env: GatewayEnv, product: Product, state: string): string {
  const url = new URL(env.authorizeUrl);
  url.searchParams.set("client_id", env.clientId);
  url.searchParams.set("redirect_uri", `${env.issuer}/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES[product].join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "select_account consent");
  url.searchParams.set("include_granted_scopes", "false");
  return url.href;
}

export async function exchangeGoogleCode(env: GatewayEnv, code: string, product: Product): Promise<GoogleProps> {
  const tokens = await tokenRequest(env, {
    code,
    grant_type: "authorization_code",
    redirect_uri: `${env.issuer}/callback`,
  });
  const email = await readEmail(env, tokens.accessToken);
  return { product, email, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt };
}

export async function ensureFresh(env: GatewayEnv, props: GoogleProps): Promise<GoogleProps> {
  if (props.expiresAt - env.now() > GOOGLE_SKEW_MS) return props;
  return refreshGoogle(env, props);
}

export async function refreshGoogle(env: GatewayEnv, props: GoogleProps): Promise<GoogleProps> {
  const tokens = await tokenRequest(env, { grant_type: "refresh_token", refresh_token: props.refreshToken });
  return {
    product: props.product,
    email: props.email,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken.length > 0 ? tokens.refreshToken : props.refreshToken,
    expiresAt: tokens.expiresAt,
  };
}

type TokenPair = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
};

async function tokenRequest(env: GatewayEnv, fields: Readonly<Record<string, string>>): Promise<TokenPair> {
  let response: Response;
  try {
    response = await env.fetch(env.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        client_id: env.clientId,
        client_secret: env.clientSecret,
        ...fields,
      }),
    });
  } catch {
    throw new GoogleAuthError("temporary", "the Google token request did not connect");
  }
  const text = await response.text();
  if (response.status >= 500 || response.status === 429) {
    throw new GoogleAuthError("temporary", "the Google token request failed");
  }
  if (!response.ok) {
    throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new GoogleAuthError("temporary", "the Google token request returned a body that is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new GoogleAuthError("temporary", "the Google token request returned no token");
  }
  const record = parsed as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  const refreshToken = typeof record.refresh_token === "string" ? record.refresh_token : "";
  if (accessToken.length === 0) throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  if (fields.grant_type === "authorization_code" && refreshToken.length === 0) {
    throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  }
  const seconds = typeof record.expires_in === "number" && record.expires_in > 0 ? record.expires_in : 3600;
  return { accessToken, refreshToken, expiresAt: env.now() + seconds * 1000 };
}

async function readEmail(env: GatewayEnv, accessToken: string): Promise<string> {
  let response: Response;
  try {
    response = await env.fetch(env.userInfoUrl, { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" } });
  } catch {
    throw new GoogleAuthError("temporary", "the Google account did not return an email");
  }
  if (!response.ok) throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await response.text());
  } catch {
    throw new GoogleAuthError("temporary", "the Google account did not return an email");
  }
  if (typeof parsed !== "object" || parsed === null) throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  const record = parsed as Record<string, unknown>;
  const email = record.email;
  if (typeof email !== "string" || email.length === 0 || email.length > 320 || record.email_verified !== true) {
    throw new GoogleAuthError("invalid_grant", "sign in to Google again");
  }
  return email;
}

export async function googleApi(env: GatewayEnv, token: string, path: string, init?: { method?: string; body?: string }): Promise<unknown> {
  let response: Response;
  try {
    response = await env.fetch(`${env.apiBase}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(init?.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init?.body === undefined ? {} : { body: init.body }),
    });
  } catch {
    throw new GoogleApiError(0, "the Google API did not connect");
  }
  const text = await response.text();
  if (response.status === 401) throw new GoogleApiError(401, "the Google API refused the token");
  if (!response.ok) {
    const detail = shortApiMessage(text, [token]);
    throw new GoogleApiError(response.status, detail.length > 0 ? `the Google API answered ${String(response.status)}: ${detail}` : `the Google API answered ${String(response.status)}`);
  }
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new GoogleApiError(response.status, "the Google API returned a body that is not JSON");
  }
}

function shortApiMessage(text: string, secrets: readonly string[]): string {
  let message = text;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      const error = record.error;
      if (typeof error === "object" && error !== null) {
        const inner = (error as Record<string, unknown>).message;
        if (typeof inner === "string") message = inner;
      } else if (typeof record.error_description === "string") {
        message = record.error_description;
      }
    }
  } catch {
    message = text;
  }
  return redactText(message, secrets).replace(/\s+/g, " ").trim().slice(0, 180);
}
