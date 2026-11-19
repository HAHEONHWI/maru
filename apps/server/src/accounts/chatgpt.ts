import type { FetchLike } from "../providers/types.js";
import {
  OAuthError,
  REGISTRATION_SENTINEL,
  checkState,
  createNonce,
  createPkce,
  createState,
  issuedClientId,
  listenLoopback,
  verifyIdToken,
  type IdTokenClaims,
} from "./oauth.js";

export const CHATGPT_ISSUER = "https://auth.openai.com";
export const CHATGPT_AUTHORIZE_PATH = "/api/accounts/authorize";
export const CHATGPT_TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
export const CHATGPT_RESOURCE = "https://api.openai.com/v1";
export const CHATGPT_SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
export const CHATGPT_SHARING_SCOPE = "chatgpt.tokens.use.direct";
export const DYNAMIC_AGENT_CLIENT = "dynamic_agent_client";
export const AGENT_NAME_HINT = "Maru";
export const REDIRECT_PATH = "/auth/callback";

export type ChatGptCredential = {
  readonly clientId: string;
  readonly subject: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
  readonly scopes: readonly string[];
  readonly idToken: string;
  readonly idTokenIat: number;
};

export type ChatGptRefresh = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
  readonly scopes: readonly string[];
};

export class ChatGptSignInError extends Error {
  override name = "ChatGptSignInError";

  readonly code: "scope" | "state" | "client" | "access_denied" | "token" | "discovery";

  constructor(code: ChatGptSignInError["code"], message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

export class ChatGptRefreshError extends Error {
  override name = "ChatGptRefreshError";

  readonly code: string;
  /** The refresh token must not be sent again. `invalid_client` is not final. */
  readonly final: boolean;

  constructor(code: string, final: boolean, message: string) {
    super(message);
    this.code = code;
    this.final = final;
  }
}

type Discovery = {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
};

export async function signInWithChatGpt(deps: {
  readonly fetch: FetchLike;
  readonly issuer: string;
  readonly hostId: string;
  readonly clientId?: string;
  readonly open?: (authorizeUrl: string) => boolean | Promise<boolean>;
  readonly readPaste?: () => string | Promise<string>;
  readonly now: Date;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}): Promise<ChatGptCredential> {
  const discovery = await discover(deps.fetch, deps.issuer, deps.signal);
  const pkce = createPkce();
  const state = createState();
  const nonce = createNonce();
  const registering = deps.clientId === undefined;
  const pendingClientId = registering ? REGISTRATION_SENTINEL : deps.clientId;
  const callback = await listenLoopback({
    path: REDIRECT_PATH,
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
    ...(deps.readPaste === undefined ? {} : { readPaste: deps.readPaste }),
    open: (redirectUri) => {
      const authorizeUrl = authorizationUrl(discovery.authorizationEndpoint, {
        redirectUri,
        clientId: registering ? DYNAMIC_AGENT_CLIENT : pendingClientId,
        hostId: deps.hostId,
        registering,
        state,
        nonce,
        challenge: pkce.challenge,
      });
      if (deps.open === undefined) return false;
      return deps.open(authorizeUrl);
    },
  });
  try {
    checkState(state, callback.params.state);
  } catch (error) {
    if (error instanceof OAuthError && error.code === "state") {
      throw new ChatGptSignInError("state", error.message, { cause: error });
    }
    throw error;
  }
  if (callback.params.error !== undefined) {
    const code = callback.params.error === "access_denied" ? "access_denied" : "token";
    throw new ChatGptSignInError(code, "the sign-in was not authorized");
  }
  const code = callback.params.code;
  if (code === undefined || code.length === 0) throw new ChatGptSignInError("token", "the callback did not include a code");
  let clientId: string;
  try {
    clientId = issuedClientId({
      pendingClientId,
      ...(callback.params.client_id === undefined ? {} : { returnedClientId: callback.params.client_id }),
    });
  } catch (error) {
    if (error instanceof OAuthError) throw new ChatGptSignInError("client", error.message, { cause: error });
    throw error;
  }
  if (clientId === DYNAMIC_AGENT_CLIENT || clientId === REGISTRATION_SENTINEL) {
    throw new ChatGptSignInError("client", "the registration sentinel is not a client id");
  }
  const token = await postForm(deps.fetch, discovery.tokenEndpoint, {
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    code_verifier: pkce.verifier,
    redirect_uri: callback.redirectUri,
    resource: CHATGPT_RESOURCE,
  }, deps.signal);
  const idToken = token.idToken;
  if (idToken === undefined) throw new ChatGptSignInError("token", "the token response did not include an ID token");
  const claims = await verifiedClaims(deps.fetch, deps.issuer, idToken, clientId, nonce, deps.now, deps.signal);
  if (!token.scopes.includes(CHATGPT_SHARING_SCOPE)) {
    throw new ChatGptSignInError("scope", "the plan was not shared");
  }
  return {
    clientId,
    subject: claims.sub,
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt: expiry(deps.now, token.expiresIn),
    scopes: token.scopes,
    idToken,
    idTokenIat: claims.iat,
  };
}

export async function refreshChatGpt(
  credential: { readonly clientId: string; readonly refreshToken: string },
  deps: { readonly fetch: FetchLike; readonly issuer: string; readonly now: Date; readonly signal?: AbortSignal },
): Promise<ChatGptRefresh> {
  const discovery = await discover(deps.fetch, deps.issuer, deps.signal);
  const token = await postRefresh(deps.fetch, discovery.tokenEndpoint, {
    grant_type: "refresh_token",
    client_id: credential.clientId,
    refresh_token: credential.refreshToken,
    resource: CHATGPT_RESOURCE,
  }, deps.signal);
  return {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt: expiry(deps.now, token.expiresIn),
    scopes: token.scopes,
  };
}

export async function loadIssuerKeys(
  fetchImpl: FetchLike,
  issuer: string,
  signal?: AbortSignal,
): Promise<readonly Record<string, unknown>[]> {
  const discovery = await discover(fetchImpl, issuer, signal);
  const body = await getJson(fetchImpl, discovery.jwksUri, signal);
  if (!isRecord(body) || !Array.isArray(body.keys)) throw new ChatGptSignInError("discovery", "the issuer did not publish keys");
  const keys: Record<string, unknown>[] = [];
  for (const key of body.keys) {
    if (isRecord(key)) keys.push(key);
  }
  return keys;
}

function authorizationUrl(
  endpoint: string,
  input: {
    readonly redirectUri: string;
    readonly clientId: string;
    readonly hostId: string;
    readonly registering: boolean;
    readonly state: string;
    readonly nonce: string;
    readonly challenge: string;
  },
): string {
  const url = new URL(endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  if (input.registering) url.searchParams.set("agent_name_hint", AGENT_NAME_HINT);
  url.searchParams.set("ext_agent_host_id", input.hostId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", CHATGPT_SCOPES);
  url.searchParams.set("resource", CHATGPT_RESOURCE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", input.challenge);
  return url.toString();
}

async function verifiedClaims(
  fetchImpl: FetchLike,
  issuer: string,
  idToken: string | undefined,
  audience: string,
  nonce: string,
  now: Date,
  signal: AbortSignal | undefined,
): Promise<IdTokenClaims> {
  if (idToken === undefined) throw new ChatGptSignInError("token", "the token response did not include an ID token");
  const keys = await loadIssuerKeys(fetchImpl, issuer, signal);
  try {
    return verifyIdToken(idToken, { keys, issuer, audience, nonce, now });
  } catch (error) {
    if (error instanceof OAuthError) throw new ChatGptSignInError("token", error.message, { cause: error });
    throw error;
  }
}

type TokenBody = {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly idToken?: string;
  readonly expiresIn: number;
  readonly scopes: readonly string[];
};

async function postForm(
  fetchImpl: FetchLike,
  url: string,
  fields: Readonly<Record<string, string>>,
  signal: AbortSignal | undefined,
): Promise<TokenBody> {
  const response = await request(fetchImpl, url, fields, signal);
  if (!response.ok) throw new ChatGptSignInError("token", "the token request was rejected");
  return readToken(await readBody(response), true);
}

async function postRefresh(
  fetchImpl: FetchLike,
  url: string,
  fields: Readonly<Record<string, string>>,
  signal: AbortSignal | undefined,
): Promise<TokenBody> {
  let response: Response;
  try {
    response = await request(fetchImpl, url, fields, signal);
  } catch (error) {
    if (error instanceof ChatGptRefreshError) throw error;
    throw new ChatGptRefreshError("network", false, "the token request failed");
  }
  let body: unknown;
  try {
    body = await readBody(response);
  } catch {
    throw new ChatGptRefreshError("network", false, "the token response was not JSON");
  }
  if (!response.ok) {
    const code = oauthErrorCode(body);
    if (code === "invalid_client") throw new ChatGptRefreshError(code, false, "the ChatGPT client configuration is unusable");
    if (code !== undefined && finalRefreshCode(code)) {
      throw new ChatGptRefreshError(code, true, "the refresh token is no longer valid");
    }
    throw new ChatGptRefreshError(code ?? "network", false, "the token request failed");
  }
  try {
    return readToken(body, false);
  } catch {
    throw new ChatGptRefreshError("network", false, "the token response was not usable");
  }
}

function finalRefreshCode(code: string): boolean {
  return code === "invalid_grant" || code === "invalid_refresh_token" || code === "token_expired" || code.startsWith("refresh_token_");
}

function oauthErrorCode(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  if (typeof body.error === "string" && body.error.length > 0) return body.error;
  if (isRecord(body.error) && typeof body.error.code === "string") return body.error.code;
  return undefined;
}

async function request(
  fetchImpl: FetchLike,
  url: string,
  fields: Readonly<Record<string, string>>,
  signal: AbortSignal | undefined,
): Promise<Response> {
  return fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(fields).toString(),
    ...(signal === undefined ? {} : { signal }),
  });
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  return JSON.parse(text) as unknown;
}

function readToken(body: unknown, requireIdToken: boolean): TokenBody {
  if (!isRecord(body)) throw new ChatGptSignInError("token", "the token response was not usable");
  const accessToken = body.access_token;
  const refreshToken = body.refresh_token;
  const expiresIn = body.expires_in;
  if (typeof accessToken !== "string" || accessToken.length === 0) {
    throw new ChatGptSignInError("token", "the token response was not usable");
  }
  if (typeof refreshToken !== "string" || refreshToken.length === 0) {
    throw new ChatGptSignInError("token", "the token response was not usable");
  }
  if (typeof expiresIn !== "number" || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new ChatGptSignInError("token", "the token response was not usable");
  }
  const idToken = typeof body.id_token === "string" && body.id_token.length > 0 ? body.id_token : undefined;
  if (requireIdToken && idToken === undefined) throw new ChatGptSignInError("token", "the token response did not include an ID token");
  return {
    accessToken,
    refreshToken,
    expiresIn,
    scopes: scopesOf(body.scope),
    ...(idToken === undefined ? {} : { idToken }),
  };
}

function scopesOf(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value.split(/\s+/).filter((scope) => scope.length > 0);
}

function expiry(now: Date, expiresIn: number): string {
  return new Date(now.getTime() + expiresIn * 1000).toISOString();
}

async function discover(fetchImpl: FetchLike, issuer: string, signal: AbortSignal | undefined): Promise<Discovery> {
  let issuerUrl: URL;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    throw new ChatGptSignInError("discovery", "the issuer URL is not valid");
  }
  if (issuerUrl.protocol !== "https:" && issuerUrl.protocol !== "http:") {
    throw new ChatGptSignInError("discovery", "the issuer URL is not valid");
  }
  const wellKnown = new URL("/.well-known/openid-configuration", issuerUrl);
  const body = await getJson(fetchImpl, wellKnown.toString(), signal);
  if (!isRecord(body)) throw new ChatGptSignInError("discovery", "the issuer configuration was not usable");
  if (typeof body.issuer === "string" && body.issuer !== issuer.replace(/\/$/, "") && body.issuer !== issuer) {
    throw new ChatGptSignInError("discovery", "the issuer configuration was not usable");
  }
  return {
    authorizationEndpoint: httpUrl(body.authorization_endpoint, "the issuer configuration was not usable"),
    tokenEndpoint: httpUrl(body.token_endpoint, "the issuer configuration was not usable"),
    jwksUri: httpUrl(body.jwks_uri, "the issuer configuration was not usable"),
  };
}

function httpUrl(value: unknown, message: string): string {
  if (typeof value !== "string") throw new ChatGptSignInError("discovery", message);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ChatGptSignInError("discovery", message);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new ChatGptSignInError("discovery", message);
  return url.toString();
}

async function getJson(fetchImpl: FetchLike, url: string, signal: AbortSignal | undefined): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json" },
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (error instanceof ChatGptRefreshError) throw error;
    throw new ChatGptSignInError("discovery", "the issuer could not be reached", { cause: error });
  }
  if (!response.ok) throw new ChatGptSignInError("discovery", "the issuer could not be reached");
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch (error) {
    throw new ChatGptSignInError("discovery", "the issuer configuration was not usable", { cause: error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
