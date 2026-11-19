import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { closeServer, listenLocal, readBody, sendJson } from "./http.ts";

export const TYPED_CLIENT_ID = "synthetic-client-typed";
export const TYPED_CLIENT_SECRET = "synthetic-client-secret";
export const CALLBACK_PATH = "/oauth/callback";
export const METADATA_DOCUMENT_PATH = "/oauth/client-metadata.json";

export type RegistrationMode = "dynamic" | "metadata-document" | "both" | "none";

export type FakeAuthFaults = {
  readonly omitPkceMethods?: boolean;
  readonly issuerMismatch?: boolean;
  readonly omitIss?: boolean;
  readonly dropIss?: boolean;
  readonly keepRefreshToken?: boolean;
  readonly exactRedirectPort?: boolean;
  readonly noRefreshToken?: boolean;
};

export type AuthorizeRecord = {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallengeMethod: string | null;
  readonly hasCodeChallenge: boolean;
  readonly hasState: boolean;
  readonly resource: string | null;
};

export type TokenRecord = {
  readonly grantType: string;
  readonly clientId: string | null;
  readonly resource: string | null;
  readonly hasCodeVerifier: boolean;
  readonly hasClientSecret: boolean;
};

export type FakeAuthServer = {
  readonly issuer: string;
  readonly metadataDocumentUrl: string;
  readonly registrations: number;
  readonly metadataDocumentFetches: number;
  readonly authorizeRequests: readonly AuthorizeRecord[];
  readonly tokenRequests: readonly TokenRecord[];
  isAccessToken(token: string): boolean;
  isRefreshToken(token: string): boolean;
  close(): Promise<void>;
};

const FIXTURES = new URL("./fixtures/", import.meta.url);

export function fixture(name: string, values: Readonly<Record<string, string>>): Record<string, unknown> {
  let text = readFileSync(new URL(name, FIXTURES), "utf8");
  for (const [key, value] of Object.entries(values)) text = text.replaceAll(`{${key}}`, value);
  return JSON.parse(text) as Record<string, unknown>;
}

export function loopbackRedirectMatches(registered: string, presented: string, exactPort: boolean): boolean {
  if (registered === presented) return true;
  if (exactPort) return false;
  let expected: URL;
  let actual: URL;
  try {
    expected = new URL(registered);
    actual = new URL(presented);
  } catch {
    return false;
  }
  if (expected.protocol !== "http:" || actual.protocol !== "http:") return false;
  if (expected.hostname !== "127.0.0.1" && expected.hostname !== "localhost") return false;
  if (expected.port !== "" && expected.port !== actual.port) return false;
  return expected.hostname === actual.hostname && expected.pathname === actual.pathname && actual.search === "";
}

export async function startFakeAuthServer(
  options: { registration?: RegistrationMode; faults?: FakeAuthFaults; accessTtlSeconds?: number } = {},
): Promise<FakeAuthServer> {
  const registration = options.registration ?? "both";
  const faults = options.faults ?? {};
  const ttl = options.accessTtlSeconds ?? 3600;
  const clients = new Map<string, { redirects: string[]; secret: string | null }>();
  const codes = new Map<string, { clientId: string; redirectUri: string; challenge: string; resource: string | null }>();
  const liveAccess = new Set<string>();
  const liveRefresh = new Map<string, string>();
  const authorizeRequests: AuthorizeRecord[] = [];
  const tokenRequests: TokenRecord[] = [];
  let registrations = 0;
  let metadataDocumentFetches = 0;
  let origin = "";
  const wrongIssuer = "http://issuer.invalid";
  const issuer = (): string => (faults.issuerMismatch === true ? wrongIssuer : origin);

  function metadata(): Record<string, unknown> {
    const body = fixture("authorization-server.json", { issuer: origin });
    body.issuer = issuer();
    if (faults.omitPkceMethods === true) delete body.code_challenge_methods_supported;
    if (registration !== "dynamic" && registration !== "both") delete body.registration_endpoint;
    if (registration !== "metadata-document" && registration !== "both") delete body.client_id_metadata_document_supported;
    if (faults.omitIss === true) delete body.authorization_response_iss_parameter_supported;
    return body;
  }

  function mint(kind: string): string {
    return `synthetic-${kind}-${randomBytes(12).toString("base64url")}`;
  }

  function issue(clientId: string): Record<string, unknown> {
    const access = mint("access");
    liveAccess.add(access);
    const body: Record<string, unknown> = { access_token: access, token_type: "Bearer", expires_in: ttl, scope: "pages.read pages.write" };
    if (faults.noRefreshToken !== true) {
      const refresh = mint("refresh");
      liveRefresh.set(refresh, clientId);
      body.refresh_token = refresh;
    }
    return body;
  }

  async function clientFor(clientId: string): Promise<{ redirects: string[]; secret: string | null } | undefined> {
    const known = clients.get(clientId);
    if (known !== undefined) return known;
    if (clientId !== origin + METADATA_DOCUMENT_PATH) return undefined;
    if (registration !== "metadata-document" && registration !== "both") return undefined;
    const response = await fetch(clientId);
    if (!response.ok) return undefined;
    const document = (await response.json()) as { client_id?: unknown; redirect_uris?: unknown };
    if (document.client_id !== clientId || !Array.isArray(document.redirect_uris)) return undefined;
    metadataDocumentFetches += 1;
    const entry = { redirects: document.redirect_uris.filter((item): item is string => typeof item === "string"), secret: null };
    clients.set(clientId, entry);
    return entry;
  }

  function oauthError(response: ServerResponse, status: number, error: string, description: string): void {
    sendJson(response, status, { error, error_description: description });
  }

  async function authorize(url: URL, response: ServerResponse): Promise<void> {
    const clientId = url.searchParams.get("client_id") ?? "";
    const redirectUri = url.searchParams.get("redirect_uri") ?? "";
    const challenge = url.searchParams.get("code_challenge");
    const method = url.searchParams.get("code_challenge_method");
    const state = url.searchParams.get("state");
    const resource = url.searchParams.get("resource");
    authorizeRequests.push({
      clientId,
      redirectUri,
      codeChallengeMethod: method,
      hasCodeChallenge: challenge !== null,
      hasState: state !== null,
      resource,
    });
    const client = await clientFor(clientId);
    if (client === undefined) {
      oauthError(response, 400, "invalid_client", "unknown client_id");
      return;
    }
    const exact = faults.exactRedirectPort === true;
    if (!client.redirects.some((registered) => loopbackRedirectMatches(registered, redirectUri, exact))) {
      oauthError(response, 400, "invalid_request", "redirect_uri is not registered");
      return;
    }
    if (challenge === null || method !== "S256") {
      oauthError(response, 400, "invalid_request", "PKCE S256 is required");
      return;
    }
    const code = mint("code");
    codes.set(code, { clientId, redirectUri, challenge, resource });
    const location = new URL(redirectUri);
    location.searchParams.set("code", code);
    if (state !== null) location.searchParams.set("state", state);
    if (faults.omitIss !== true && faults.dropIss !== true) location.searchParams.set("iss", issuer());
    response.writeHead(302, { location: location.toString(), "cache-control": "no-store" });
    response.end();
  }

  function token(form: URLSearchParams, response: ServerResponse): void {
    const grantType = form.get("grant_type") ?? "";
    const clientId = form.get("client_id");
    const resource = form.get("resource");
    tokenRequests.push({
      grantType,
      clientId,
      resource,
      hasCodeVerifier: form.has("code_verifier"),
      hasClientSecret: form.has("client_secret"),
    });
    const client = clientId === null ? undefined : clients.get(clientId);
    if (client !== undefined && client.secret !== null && form.get("client_secret") !== client.secret) {
      oauthError(response, 401, "invalid_client", "the client secret does not match");
      return;
    }
    if (grantType === "authorization_code") {
      const entry = codes.get(form.get("code") ?? "");
      if (entry === undefined) {
        oauthError(response, 400, "invalid_grant", "unknown or used code");
        return;
      }
      codes.delete(form.get("code") ?? "");
      if (entry.clientId !== clientId || entry.redirectUri !== form.get("redirect_uri")) {
        oauthError(response, 400, "invalid_grant", "the client or redirect does not match the authorization request");
        return;
      }
      const verifier = form.get("code_verifier") ?? "";
      if (createHash("sha256").update(verifier).digest("base64url") !== entry.challenge) {
        oauthError(response, 400, "invalid_grant", "PKCE verification failed");
        return;
      }
      if (entry.resource !== resource) {
        oauthError(response, 400, "invalid_target", "resource does not match the authorization request");
        return;
      }
      sendJson(response, 200, issue(entry.clientId));
      return;
    }
    if (grantType === "refresh_token") {
      const presented = form.get("refresh_token") ?? "";
      const owner = liveRefresh.get(presented);
      if (owner === undefined || owner !== clientId) {
        oauthError(response, 400, "invalid_grant", "unknown or rotated refresh token");
        return;
      }
      if (faults.keepRefreshToken === true) {
        const access = mint("access");
        liveAccess.add(access);
        sendJson(response, 200, { access_token: access, token_type: "Bearer", expires_in: ttl });
        return;
      }
      liveRefresh.delete(presented);
      sendJson(response, 200, issue(owner));
      return;
    }
    oauthError(response, 400, "unsupported_grant_type", grantType);
  }

  async function register(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (registration !== "dynamic" && registration !== "both") {
      sendJson(response, 404, { error: "not_found" });
      return;
    }
    let body: { redirect_uris?: unknown };
    try {
      body = JSON.parse(await readBody(request)) as { redirect_uris?: unknown };
    } catch {
      oauthError(response, 400, "invalid_client_metadata", "the body is not JSON");
      return;
    }
    if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
      oauthError(response, 400, "invalid_redirect_uri", "redirect_uris is required");
      return;
    }
    const redirects = body.redirect_uris.filter((item): item is string => typeof item === "string");
    const clientId = mint("client");
    clients.set(clientId, { redirects, secret: null });
    registrations += 1;
    sendJson(response, 201, {
      client_id: clientId,
      client_id_issued_at: 0,
      redirect_uris: redirects,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    const route = `${request.method ?? "GET"} ${url.pathname}`;
    const work = async (): Promise<void> => {
      if (route === "GET /.well-known/oauth-authorization-server") sendJson(response, 200, metadata());
      else if (route === `GET ${METADATA_DOCUMENT_PATH}`) sendJson(response, 200, fixture("client-metadata.json", { issuer: origin }));
      else if (route === "GET /authorize") await authorize(url, response);
      else if (route === "POST /token") token(new URLSearchParams(await readBody(request)), response);
      else if (route === "POST /register") await register(request, response);
      else sendJson(response, 404, { error: "not_found" });
    };
    work().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "server_error" });
      else response.end();
    });
  });
  origin = await listenLocal(server);
  clients.set(TYPED_CLIENT_ID, {
    redirects: [`http://127.0.0.1${CALLBACK_PATH}`, `http://localhost${CALLBACK_PATH}`],
    secret: TYPED_CLIENT_SECRET,
  });

  return {
    get issuer() {
      return issuer();
    },
    metadataDocumentUrl: origin + METADATA_DOCUMENT_PATH,
    get registrations() {
      return registrations;
    },
    get metadataDocumentFetches() {
      return metadataDocumentFetches;
    },
    authorizeRequests,
    tokenRequests,
    isAccessToken: (value) => liveAccess.has(value),
    isRefreshToken: (value) => liveRefresh.has(value),
    close: () => closeServer(server),
  };
}
