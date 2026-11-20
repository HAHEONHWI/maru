import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  refreshAuthorization,
  startAuthorization,
  validateAuthorizationResponseIssuer,
  type AuthorizationServerMetadata,
  type OAuthClientInformationMixed,
  type OAuthProtectedResourceMetadata,
  type OAuthTokens,
} from "@modelcontextprotocol/client";
import { checkState, createState, listenLoopback } from "../../src/accounts/oauth.ts";

export const CALLBACK = "/oauth/callback";

export type Discovery = {
  readonly serverUrl: string;
  readonly challengeStatus: number;
  readonly challengeMetadataUrl: string | null;
  readonly challengeScope: string | null;
  readonly resource: OAuthProtectedResourceMetadata | null;
  readonly resourceFrom: "challenge" | "well-known" | "none";
  readonly authorizationServerUrl: string;
  readonly metadata: AuthorizationServerMetadata;
};

export type ClientChoice =
  | { readonly kind: "typed"; readonly clientId: string; readonly clientSecret?: string }
  | { readonly kind: "metadata-document"; readonly url: string }
  | { readonly kind: "dynamic"; readonly reuse?: { readonly clientId: string; readonly clientSecret?: string } };

export type ClientPath = ClientChoice["kind"];

export type Browser = {
  readonly loopback: boolean;
  open(authorizationUrl: string): Promise<void>;
  paste(authorizationUrl: string): Promise<string>;
};

export type SignIn = {
  readonly path: ClientPath;
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly redirectUri: string;
  readonly authorizationUrl: string;
  readonly pasted: boolean;
  readonly issChecked: boolean;
  readonly credential: Credential;
};

export type Credential = {
  readonly issuer: string;
  readonly authorizationServerUrl: string;
  readonly tokenEndpoint: string;
  readonly authMethods: readonly string[];
  readonly clientId: string;
  readonly clientSecret?: string;
  readonly resource: string;
  readonly scopes: readonly string[];
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number | null;
};

export class SignInError extends Error {
  override name = "SignInError";
}

export async function discover(serverUrl: string, fetchFn: typeof fetch = fetch): Promise<Discovery> {
  const probe = await fetchFn(serverUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  await probe.body?.cancel();
  const params = probe.status === 401 ? extractWWWAuthenticateParams(probe) : {};
  const challengeMetadataUrl = params.resourceMetadataUrl?.toString() ?? null;
  const resource: OAuthProtectedResourceMetadata | null = await discoverOAuthProtectedResourceMetadata(
    serverUrl,
    challengeMetadataUrl === null ? {} : { resourceMetadataUrl: challengeMetadataUrl },
    fetchFn,
  ).catch(() => null);
  const resourceFrom = resource === null ? "none" : challengeMetadataUrl === null ? "well-known" : "challenge";
  const authorizationServerUrl = resource?.authorization_servers?.[0] ?? new URL("/", serverUrl).toString();
  const metadata = await discoverAuthorizationServerMetadata(authorizationServerUrl, { fetchFn });
  if (metadata === undefined) throw new SignInError(`no authorization server metadata at ${authorizationServerUrl}`);
  return {
    serverUrl,
    challengeStatus: probe.status,
    challengeMetadataUrl,
    challengeScope: params.scope ?? null,
    resource,
    resourceFrom,
    authorizationServerUrl,
    metadata,
  };
}

export function discoveryProblem(discovery: Discovery): string | null {
  const methods = discovery.metadata.code_challenge_methods_supported;
  if (methods === undefined) return "the metadata does not list code_challenge_methods_supported, so Maru refuses the server";
  if (!methods.includes("S256")) return `the metadata lists ${methods.join(", ")} and not S256`;
  if (discovery.resource !== null && !sameResource(discovery.resource.resource, discovery.serverUrl)) {
    return `the protected resource ${discovery.resource.resource} is not the server ${discovery.serverUrl}`;
  }
  return null;
}

export function offeredPaths(discovery: Discovery): ClientPath[] {
  const paths: ClientPath[] = ["typed"];
  if (discovery.metadata.client_id_metadata_document_supported === true) paths.push("metadata-document");
  if (discovery.metadata.registration_endpoint !== undefined) paths.push("dynamic");
  return paths;
}

export function chooseClient(
  discovery: Discovery,
  input: { readonly typed?: { clientId: string; clientSecret?: string }; readonly metadataUrl?: string },
): ClientChoice | null {
  if (input.typed !== undefined) return { kind: "typed", ...input.typed };
  if (input.metadataUrl !== undefined && discovery.metadata.client_id_metadata_document_supported === true) {
    return { kind: "metadata-document", url: input.metadataUrl };
  }
  if (discovery.metadata.registration_endpoint !== undefined) return { kind: "dynamic" };
  return null;
}

export async function signIn(options: {
  readonly discovery: Discovery;
  readonly client: ClientChoice;
  readonly browser: Browser;
  readonly scope?: string;
  readonly timeoutMs?: number;
}): Promise<SignIn> {
  const { discovery, browser } = options;
  const problem = discoveryProblem(discovery);
  if (problem !== null) throw new SignInError(problem);
  const metadata = discovery.metadata;
  const asUrl = discovery.authorizationServerUrl;
  const resource = discovery.resource?.resource ?? discovery.serverUrl;
  const scope = options.scope ?? scopeOf(discovery);
  const state = createState();
  let pending: { information: OAuthClientInformationMixed; verifier: string; url: string } | null = null;
  let pasted = false;
  const callback = await listenLoopback({
    path: CALLBACK,
    timeoutMs: options.timeoutMs ?? 300_000,
    open: async (redirectUri) => {
      const information = await clientInformation(options.client, metadata, redirectUri, scope);
      const started = await startAuthorization(asUrl, {
        metadata,
        clientInformation: information,
        redirectUrl: redirectUri,
        ...(scope === "" ? {} : { scope }),
        state,
        resource,
      });
      pending = { information, verifier: started.codeVerifier, url: started.authorizationUrl.toString() };
      if (!browser.loopback) return false;
      await browser.open(pending.url);
      return true;
    },
    readPaste: () => {
      pasted = true;
      if (pending === null) throw new SignInError("the authorization URL was not built");
      return browser.paste(pending.url);
    },
  });
  const started = pending as { information: OAuthClientInformationMixed; verifier: string; url: string } | null;
  if (started === null) throw new SignInError("the authorization URL was not built");
  const params = callback.params;
  if (params.error !== undefined) throw new SignInError(`the authorization server refused: ${params.error}`);
  checkState(state, params.state);
  validateAuthorizationResponseIssuer({
    iss: params.iss,
    expectedIssuer: metadata.issuer,
    issParameterSupported: metadata.authorization_response_iss_parameter_supported === true,
  });
  const code = params.code;
  if (code === undefined) throw new SignInError("the callback carries no code");
  const tokens = await exchangeAuthorization(asUrl, {
    metadata,
    clientInformation: started.information,
    authorizationCode: code,
    ...(params.iss === undefined ? {} : { iss: params.iss }),
    codeVerifier: started.verifier,
    redirectUri: callback.redirectUri,
    resource,
  });
  const secret = started.information.client_secret;
  return {
    path: options.client.kind,
    clientId: started.information.client_id,
    ...(secret === undefined ? {} : { clientSecret: secret }),
    redirectUri: callback.redirectUri,
    authorizationUrl: started.url,
    pasted,
    issChecked: params.iss !== undefined,
    credential: credentialOf(discovery, started.information, resource, tokens, Date.now()),
  };
}

export async function refreshCredential(credential: Credential, now: number): Promise<Credential> {
  if (credential.refreshToken === null) throw new SignInError("the credential has no refresh token");
  const metadata: AuthorizationServerMetadata = {
    issuer: credential.issuer,
    authorization_endpoint: credential.tokenEndpoint,
    token_endpoint: credential.tokenEndpoint,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: [...credential.authMethods],
  };
  const information: OAuthClientInformationMixed = {
    client_id: credential.clientId,
    ...(credential.clientSecret === undefined ? {} : { client_secret: credential.clientSecret }),
  };
  const tokens = await refreshAuthorization(credential.authorizationServerUrl, {
    metadata,
    clientInformation: information,
    refreshToken: credential.refreshToken,
    resource: credential.resource,
  });
  return {
    ...credential,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? credential.refreshToken,
    expiresAt: tokens.expires_in === undefined ? null : now + tokens.expires_in * 1000,
    scopes: tokens.scope === undefined ? credential.scopes : splitScopes(tokens.scope),
  };
}

async function clientInformation(
  choice: ClientChoice,
  metadata: AuthorizationServerMetadata,
  redirectUri: string,
  scope: string,
): Promise<OAuthClientInformationMixed> {
  if (choice.kind === "typed") {
    return { client_id: choice.clientId, ...(choice.clientSecret === undefined ? {} : { client_secret: choice.clientSecret }) };
  }
  if (choice.kind === "metadata-document") return { client_id: choice.url };
  if (choice.reuse !== undefined) {
    return { client_id: choice.reuse.clientId, ...(choice.reuse.clientSecret === undefined ? {} : { client_secret: choice.reuse.clientSecret }) };
  }
  const endpoint = metadata.registration_endpoint;
  if (endpoint === undefined) throw new SignInError("the metadata lists no registration endpoint");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_name: "Maru",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...(scope === "" ? {} : { scope }),
    }),
  });
  const body = (await response.json().catch(() => null)) as { client_id?: unknown; client_secret?: unknown; error?: unknown } | null;
  if (!response.ok || body === null || typeof body.client_id !== "string") {
    const error = typeof body?.error === "string" ? body.error : `HTTP ${String(response.status)}`;
    throw new SignInError(`the registration was refused: ${error}`);
  }
  return { client_id: body.client_id, ...(typeof body.client_secret === "string" ? { client_secret: body.client_secret } : {}) };
}

function credentialOf(
  discovery: Discovery,
  information: OAuthClientInformationMixed,
  resource: string,
  tokens: OAuthTokens,
  now: number,
): Credential {
  return {
    issuer: discovery.metadata.issuer,
    authorizationServerUrl: discovery.authorizationServerUrl,
    tokenEndpoint: discovery.metadata.token_endpoint,
    authMethods: discovery.metadata.token_endpoint_auth_methods_supported ?? [],
    clientId: information.client_id,
    ...(information.client_secret === undefined ? {} : { clientSecret: information.client_secret }),
    resource,
    scopes: tokens.scope === undefined ? [] : splitScopes(tokens.scope),
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: tokens.expires_in === undefined ? null : now + tokens.expires_in * 1000,
  };
}

function scopeOf(discovery: Discovery): string {
  if (discovery.challengeScope !== null) return discovery.challengeScope;
  const scopes = discovery.resource?.scopes_supported ?? discovery.metadata.scopes_supported ?? [];
  return scopes.join(" ");
}

function splitScopes(scope: string): string[] {
  return scope.split(" ").filter((item) => item.length > 0);
}

function sameResource(left: string, right: string): boolean {
  const trim = (value: string): string => value.replace(/\/+$/, "");
  return trim(left) === trim(right);
}
