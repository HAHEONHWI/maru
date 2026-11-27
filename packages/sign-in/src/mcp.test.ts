import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLIENT_METADATA_URL,
  OAuthError,
  SignInError,
  clientMetadataUrl,
  parseClientMetadata,
  refreshConnector,
  reportedAccount,
  signInConnector,
  type ConnectorCredential,
} from "./index.js";

const NOW = new Date("2026-11-19T00:00:00.000Z");
const METADATA_URL = "https://example.com/oauth/client-metadata.json";

describe("client metadata", () => {
  it("reads the default url and only loopback redirects", () => {
    expect(clientMetadataUrl({})).toBe(DEFAULT_CLIENT_METADATA_URL);
    expect(clientMetadataUrl({ MARU_OAUTH_CLIENT_METADATA_URL: METADATA_URL })).toBe(METADATA_URL);
    expect(clientMetadataUrl({ MARU_OAUTH_CLIENT_METADATA_URL: "" })).toBe(DEFAULT_CLIENT_METADATA_URL);
    const parsed = parseClientMetadata({
      client_id: METADATA_URL,
      redirect_uris: ["http://127.0.0.1/oauth/callback", "http://localhost:4180/oauth/callback"],
    });
    expect(parsed).toEqual({
      clientId: METADATA_URL,
      redirectUris: ["http://127.0.0.1/oauth/callback", "http://localhost:4180/oauth/callback"],
    });
    expect(() => parseClientMetadata({ redirect_uris: ["http://127.0.0.1/oauth/callback"] })).toThrow(OAuthError);
    expect(() => parseClientMetadata({ client_id: "client", client_secret: "secret", redirect_uris: ["http://127.0.0.1/cb"] })).toThrow(OAuthError);
    expect(() => parseClientMetadata({ client_id: "client", redirect_uris: ["https://example.com/callback"] })).toThrow(OAuthError);
    expect(() => parseClientMetadata({ client_id: "client", redirect_uris: ["http://127.0.0.1.example.com/callback"] })).toThrow(OAuthError);
  });

  it("keeps a lowercase mailbox and drops anything else", () => {
    expect(reportedAccount(" School@Example.com ")).toBe("school@example.com");
    expect(reportedAccount("not-an-email")).toBeNull();
    expect(reportedAccount(null)).toBeNull();
  });
});

describe("connector sign-in", () => {
  it("uses a typed client and does not register", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      const result = await signIn(fake, { clientId: "preset-client", clientSecret: "preset-secret" });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.credential.clientId).toBe("preset-client");
      expect(result.credential.clientSecret).toBe("preset-secret");
      expect(result.credential.accessToken).toBe("access-1");
      expect(result.credential.refreshToken).toBe("refresh-1");
      expect(result.credential.expiresAt).toBe("2026-11-19T00:01:30.000Z");
      expect(result.credential.scopes).toEqual(["read", "write"]);
      expect(result.credential.issuer).toBe(fake.origin);
      expect(result.credential.tokenEndpoint).toBe(`${fake.origin}/token`);
      expect(fake.counts.register).toBe(0);
      expect(fake.counts.token).toBe(1);
    } finally {
      await fake.close();
    }
  });

  it("keeps every scope a Cloudflare-sized grant names", async () => {
    const granted = Array.from({ length: 405 }, (_, index) => `account.${String(index)}:read`);
    const fake = await startIssuer({ registration: true, granted });
    try {
      const credential = await signedCredential(fake);
      expect(credential.scopes).toEqual(granted);
    } finally {
      await fake.close();
    }
  });

  it("keeps the first 1024 scopes when a grant names more, and drops a scope too long to store", async () => {
    const granted = ["x".repeat(257), ...Array.from({ length: 1100 }, (_, index) => `scope.${String(index)}`)];
    const fake = await startIssuer({ registration: true, granted });
    try {
      const credential = await signedCredential(fake);
      expect(credential.scopes).toEqual(granted.slice(1, 1025));
    } finally {
      await fake.close();
    }
  });

  it("uses a metadata document and does not register", async () => {
    const fake = await startIssuer({ metadataDocument: true });
    try {
      const result = await signIn(fake, { clientMetadataUrl: METADATA_URL });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.credential.clientId).toBe(METADATA_URL);
      expect(result.credential.clientSecret).toBeUndefined();
      expect(fake.counts.register).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("keeps the client id issued by dynamic registration", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      const result = await signIn(fake, {});
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.credential.clientId).toBe("issued-client");
      expect(result.credential.clientSecret).toBeUndefined();
      expect(fake.counts.register).toBe(1);
    } finally {
      await fake.close();
    }
  });

  it("returns needs_client when the server offers neither registration path", async () => {
    const fake = await startIssuer({});
    let opened = false;
    try {
      const result = await signIn(fake, {
        open: () => {
          opened = true;
          return false;
        },
      });
      expect(result).toEqual({ ok: false, reason: "needs_client" });
      expect(opened).toBe(false);
      expect(fake.counts.register).toBe(0);
      expect(fake.counts.token).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("throws when the server does not advertise S256", async () => {
    const fake = await startIssuer({ s256: false, registration: true });
    try {
      await expect(signIn(fake, { clientId: "preset-client" })).rejects.toBeInstanceOf(SignInError);
      expect(fake.counts.token).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("throws when metadata is missing", async () => {
    const fake = await startIssuer({ metadata: false });
    try {
      await expect(signIn(fake, { clientId: "preset-client" })).rejects.toBeInstanceOf(SignInError);
    } finally {
      await fake.close();
    }
  });

  it("throws when the callback iss does not match", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      await expect(signIn(fake, { clientId: "preset-client", iss: "https://other.example" })).rejects.toMatchObject({
        name: "OAuthError",
        code: "token",
      });
      expect(fake.counts.token).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("records the mailbox on the token response and keeps it across a refresh that omits it", async () => {
    const named = await startIssuer({ registration: true, email: "School@Example.com" });
    try {
      const result = await signIn(named, { clientId: "preset-client" });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.credential.account).toBe("school@example.com");
    } finally {
      await named.close();
    }
    const plain = await startIssuer({ registration: true });
    try {
      const refreshed = await refreshConnector(
        {
          issuer: plain.origin,
          tokenEndpoint: `${plain.origin}/token`,
          clientId: "preset-client",
          accessToken: "access-1",
          refreshToken: "refresh-1",
          expiresAt: "2026-11-19T00:01:30.000Z",
          scopes: ["read"],
          resource: plain.origin,
          account: "home@example.com",
        },
        { fetch, now: NOW },
      );
      expect(refreshed).toMatchObject({
        ok: true,
        credential: { accessToken: "access-2", account: "home@example.com" },
      });
    } finally {
      await plain.close();
    }
  });

  it("throws when the callback state does not match", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      await expect(signIn(fake, { clientId: "preset-client", state: "wrong-state" })).rejects.toMatchObject({
        name: "OAuthError",
        code: "state",
      });
      expect(fake.counts.token).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("accepts a pasted callback when the browser does not open", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      let seen = "";
      const result = await signInConnector({
        serverUrl: fake.origin,
        fetch,
        now: NOW,
        scope: "read write",
        clientId: "preset-client",
        open: (authorizeUrl) => {
          seen = authorizeUrl;
          const url = new URL(authorizeUrl);
          expect(url.searchParams.get("code_challenge_method")).toBe("S256");
          expect(url.searchParams.get("redirect_uri")).toContain("/oauth/callback");
          return false;
        },
        readPaste: () => callbackUrl(seen, fake.origin, "pasted-code"),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.credential.accessToken).toBe("access-1");
      expect(result.credential.refreshToken).toBe("refresh-1");
      expect(result.credential.account).toBeUndefined();
      expect(seen.startsWith(`${fake.origin}/authorize`)).toBe(true);
    } finally {
      await fake.close();
    }
  });
});

describe("client metadata document fallback", () => {
  it("signs in with a served document at a Notion-like server", async () => {
    const fake = await startIssuer({ metadataDocument: true, registration: true });
    const site = documentSite({ client_id: METADATA_URL, redirect_uris: ["http://127.0.0.1/oauth/callback"] });
    const logs: string[] = [];
    try {
      const result = await notionLike(fake, site.fetch, logs);
      expect(result).toMatchObject({ ok: true, client: "document", credential: { clientId: METADATA_URL } });
      expect(fake.counts.register).toBe(0);
      expect(site.reads).toBeGreaterThanOrEqual(2);
      expect(logs).toEqual(["signed in with the client metadata document"]);
    } finally {
      await fake.close();
    }
  });

  it("registers a client when the document cannot be read", async () => {
    const fake = await startIssuer({ metadataDocument: true, registration: true });
    const site = documentSite(null);
    const logs: string[] = [];
    try {
      const result = await notionLike(fake, site.fetch, logs);
      expect(result).toMatchObject({ ok: true, client: "registered", credential: { clientId: "issued-client" } });
      expect(fake.counts.register).toBe(1);
      expect(logs[0]).toContain("could not be read");
      expect(logs.at(-1)).toBe("signed in with a registered client");
    } finally {
      await fake.close();
    }
  });

  it("registers a client when the authorize step refuses the document", async () => {
    const fake = await startIssuer({ metadataDocument: true, registration: true });
    const site = documentSite({ client_id: METADATA_URL, redirect_uris: ["http://127.0.0.1/oauth/callback"] });
    const logs: string[] = [];
    let opens = 0;
    try {
      const result = await notionLike(fake, site.fetch, logs, () => {
        opens += 1;
        return opens === 1 ? "invalid_client" : undefined;
      });
      expect(result).toMatchObject({ ok: true, client: "registered", credential: { clientId: "issued-client" } });
      expect(opens).toBe(2);
      expect(fake.counts.register).toBe(1);
      expect(fake.counts.token).toBe(1);
      expect(logs.some((line) => line.includes("refused the client metadata document"))).toBe(true);
    } finally {
      await fake.close();
    }
  });

  it("registers a client when the token endpoint refuses the document", async () => {
    const fake = await startIssuer({ metadataDocument: true, registration: true, refuseDocumentToken: true });
    const site = documentSite({ client_id: METADATA_URL, redirect_uris: ["http://127.0.0.1/oauth/callback"] });
    try {
      const result = await notionLike(fake, site.fetch, []);
      expect(result).toMatchObject({ ok: true, client: "registered", credential: { clientId: "issued-client" } });
      expect(fake.counts.register).toBe(1);
    } finally {
      await fake.close();
    }
  });

  it("does not register when the server refuses the document and offers no registration", async () => {
    const fake = await startIssuer({ metadataDocument: true });
    const site = documentSite({ client_id: METADATA_URL, redirect_uris: ["http://127.0.0.1/oauth/callback"] });
    try {
      await expect(notionLike(fake, site.fetch, [], () => "invalid_client")).rejects.toMatchObject({ code: "client" });
      expect(fake.counts.register).toBe(0);
    } finally {
      await fake.close();
    }
  });

  it("does not fall back on a callback error unrelated to the client", async () => {
    const fake = await startIssuer({ metadataDocument: true, registration: true });
    const site = documentSite({ client_id: METADATA_URL, redirect_uris: ["http://127.0.0.1/oauth/callback"] });
    try {
      await expect(notionLike(fake, site.fetch, [], () => "access_denied")).rejects.toMatchObject({ code: "redirect" });
      expect(fake.counts.register).toBe(0);
    } finally {
      await fake.close();
    }
  });
});

describe("connector refresh", () => {
  it("stores the rotated refresh token", async () => {
    const fake = await startIssuer({ registration: true });
    try {
      const signed = await signIn(fake, { clientId: "preset-client" });
      if (!signed.ok) throw new Error("sign-in failed");
      const refreshed = await refreshConnector(signed.credential, { fetch, now: NOW });
      expect(refreshed).toEqual({
        ok: true,
        credential: {
          ...signed.credential,
          accessToken: "access-2",
          refreshToken: "refresh-2",
        },
      });
    } finally {
      await fake.close();
    }
  });

  it("treats invalid_grant and invalid_client as final", async () => {
    const grant = await startIssuer({ registration: true, refreshError: "invalid_grant" });
    const client = await startIssuer({ registration: true, refreshError: "invalid_client" });
    try {
      const grantCredential = await signedCredential(grant);
      const clientCredential = await signedCredential(client);
      expect(await refreshConnector(grantCredential, { fetch, now: NOW })).toEqual({
        ok: false,
        final: true,
        code: "invalid_grant",
      });
      expect(await refreshConnector(clientCredential, { fetch, now: NOW })).toEqual({
        ok: false,
        final: true,
        code: "invalid_client",
      });
    } finally {
      await grant.close();
      await client.close();
    }
  });

  it("reports a rejected fetch as a network failure", async () => {
    const credential: ConnectorCredential = {
      issuer: "https://issuer.example",
      tokenEndpoint: "https://issuer.example/token",
      clientId: "client-1",
      accessToken: "access-old",
      refreshToken: "refresh-old",
      expiresAt: NOW.toISOString(),
      scopes: ["read"],
      resource: "https://mcp.example",
    };
    const result = await refreshConnector(credential, {
      fetch: () => Promise.reject(new TypeError("network down")),
      now: NOW,
    });
    expect(result).toEqual({ ok: false, final: false, code: "network" });
  });
});

function signIn(
  fake: Issuer,
  input: {
    readonly clientId?: string;
    readonly clientSecret?: string;
    readonly clientMetadataUrl?: string;
    readonly iss?: string;
    readonly state?: string;
    readonly open?: (authorizeUrl: string) => boolean;
  },
): ReturnType<typeof signInConnector> {
  return signInConnector({
    serverUrl: fake.origin,
    fetch,
    now: NOW,
    scope: "read write",
    ...(input.clientId === undefined ? {} : { clientId: input.clientId }),
    ...(input.clientSecret === undefined ? {} : { clientSecret: input.clientSecret }),
    ...(input.clientMetadataUrl === undefined ? {} : { clientMetadataUrl: input.clientMetadataUrl }),
    open: async (authorizeUrl) => {
      if (input.open !== undefined) return input.open(authorizeUrl);
      await fetch(callbackUrl(authorizeUrl, fake.origin, "browser-code", input.iss, input.state));
      return true;
    },
  });
}

type DocumentSite = { readonly fetch: typeof fetch; reads: number };

// Serves the client metadata document at METADATA_URL, or answers 404 when `document` is null.
// Every other request goes to the local fake issuer.
function documentSite(document: Record<string, unknown> | null): DocumentSite {
  const site: DocumentSite = {
    reads: 0,
    fetch: (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== METADATA_URL) return fetch(input, init);
      site.reads += 1;
      return Promise.resolve(document === null ? new Response("", { status: 404 }) : Response.json(document));
    },
  };
  return site;
}

// Plays the browser at a Notion-like server: a URL client id is fetched and checked the way such
// a server checks it, and the callback carries `error` when the check fails or `refuse` asks for one.
function notionLike(
  fake: Issuer,
  fetchFn: typeof fetch,
  logs: string[],
  refuse?: () => string | undefined,
): ReturnType<typeof signInConnector> {
  return signInConnector({
    serverUrl: fake.origin,
    fetch: fetchFn,
    now: NOW,
    scope: "read write",
    clientMetadataUrl: METADATA_URL,
    log: (line) => {
      logs.push(line);
    },
    open: async (authorizeUrl) => {
      const authorize = new URL(authorizeUrl);
      const clientId = authorize.searchParams.get("client_id") ?? "";
      const error = refuse?.() ?? (clientId.startsWith("https://") ? await documentError(fetchFn, clientId) : undefined);
      const callback = new URL(callbackUrl(authorizeUrl, fake.origin, "browser-code"));
      if (error !== undefined) {
        callback.searchParams.delete("code");
        callback.searchParams.set("error", error);
      }
      await fetch(callback);
      return true;
    },
  });
}

async function documentError(fetchFn: typeof fetch, clientId: string): Promise<string | undefined> {
  const response = await fetchFn(clientId);
  if (!response.ok) return "invalid_client";
  try {
    return parseClientMetadata(await response.json()).clientId === clientId ? undefined : "invalid_client";
  } catch {
    return "invalid_client";
  }
}

function callbackUrl(authorizeUrl: string, issuer: string, code: string, iss?: string, state?: string): string {
  const authorize = new URL(authorizeUrl);
  const redirect = authorize.searchParams.get("redirect_uri");
  if (redirect === null) throw new Error("missing redirect");
  const url = new URL(redirect);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state ?? authorize.searchParams.get("state") ?? "");
  url.searchParams.set("iss", iss ?? issuer);
  return url.toString();
}

async function signedCredential(fake: Issuer): Promise<ConnectorCredential> {
  const signed = await signIn(fake, { clientId: "preset-client" });
  if (!signed.ok) throw new Error("sign-in failed");
  return signed.credential;
}

type Issuer = {
  readonly origin: string;
  readonly counts: { register: number; token: number };
  readonly close: () => Promise<void>;
};

function startIssuer(options: {
  readonly registration?: boolean;
  readonly metadataDocument?: boolean;
  readonly s256?: boolean;
  readonly metadata?: boolean;
  readonly refreshError?: "invalid_grant" | "invalid_client";
  readonly refuseDocumentToken?: boolean;
  readonly granted?: readonly string[];
  readonly email?: string;
}): Promise<Issuer> {
  const counts = { register: 0, token: 0 };
  const originHolder: { origin: string } = { origin: "" };
  const server = createServer((request, response) => {
    void route(request, response, counts, options, originHolder).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("no port"));
        return;
      }
      originHolder.origin = `http://127.0.0.1:${String(address.port)}`;
      resolve({
        origin: originHolder.origin,
        counts,
        close: () =>
          new Promise((done) => {
            server.close(() => {
              done();
            });
            server.closeAllConnections();
          }),
      });
    });
  });
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  counts: { register: number; token: number },
  options: {
    readonly registration?: boolean;
    readonly metadataDocument?: boolean;
    readonly s256?: boolean;
    readonly metadata?: boolean;
    readonly refreshError?: "invalid_grant" | "invalid_client";
    readonly refuseDocumentToken?: boolean;
    readonly granted?: readonly string[];
    readonly email?: string;
  },
  originHolder: { origin: string },
): Promise<void> {
  const origin = originHolder.origin;
  const url = new URL(request.url ?? "/", origin);
  if (options.metadata === false) {
    send(response, 404, { error: "not_found" });
    return;
  }
  if (request.method === "GET" && url.pathname.includes("oauth-protected-resource")) {
    send(response, 200, {
      resource: origin,
      authorization_servers: [origin],
      scopes_supported: ["read", "write"],
      bearer_methods_supported: ["header"],
    });
    return;
  }
  if (request.method === "GET" && url.pathname.includes("oauth-authorization-server")) {
    send(response, 200, {
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: options.s256 === false ? ["plain"] : ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      ...(options.registration === true ? { registration_endpoint: `${origin}/register` } : {}),
      ...(options.metadataDocument === true ? { client_id_metadata_document_supported: true } : {}),
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/register") {
    counts.register += 1;
    const body = JSON.parse(await readBody(request)) as { redirect_uris?: string[] };
    send(response, 201, {
      client_id: "issued-client",
      redirect_uris: body.redirect_uris ?? [],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
    return;
  }
  if (request.method === "POST" && url.pathname === "/token") {
    counts.token += 1;
    const params = new URLSearchParams(await readBody(request));
    if (options.refreshError !== undefined && params.get("grant_type") === "refresh_token") {
      send(response, 400, { error: options.refreshError });
      return;
    }
    if (options.refuseDocumentToken === true && (params.get("client_id") ?? "").startsWith("https://")) {
      send(response, 401, { error: "invalid_client" });
      return;
    }
    const refresh = params.get("grant_type") === "refresh_token";
    send(response, 200, {
      access_token: refresh ? "access-2" : "access-1",
      token_type: "Bearer",
      expires_in: 90,
      refresh_token: refresh ? "refresh-2" : "refresh-1",
      scope: (options.granted ?? ["read", "write"]).join(" "),
      ...(options.email === undefined ? {} : { email: options.email }),
    });
    return;
  }
  send(response, 404, { error: "not_found" });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", reject);
  });
}
