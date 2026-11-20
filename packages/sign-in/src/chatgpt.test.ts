import { createSign, generateKeyPairSync, webcrypto, type KeyObject } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ChatGptSignInError, signInWithChatGpt, type FetchLike } from "./chatgpt.js";
import { readOrCreateHostId } from "./host-id.js";

const ISSUER = "https://auth.openai.com";
const ISSUED = "oaiapp_testclient0001";
const OTHER = "oaiapp_testclient0002";
const SUBJECT = "subject-synthetic-0001";
const ACCESS = "test-access-token-canary-aaaaaaaaaaaaaaaa";
const REFRESH = "test-refresh-token-canary-bbbbbbbbbbbbbbbb";
const NEW_ACCESS = "test-access-token-canary-cccccccccccccc";
const NEW_REFRESH = "test-refresh-token-canary-dddddddddddddddd";
const SHARING = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const HOST = "urn:uuid:11111111-1111-4111-8111-111111111111";
const SIGNIN_HOST_ID_FILENAME = "signin-host-id";

type TestKey = {
  readonly kid: string;
  readonly alg: "RS256" | "ES256";
  readonly privateKey: KeyObject;
  readonly jwk: webcrypto.JsonWebKey & { readonly kid: string };
};

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

function testKey(alg: TestKey["alg"], kid: string): TestKey {
  const pair =
    alg === "RS256"
      ? generateKeyPairSync("rsa", { modulusLength: 2048 })
      : generateKeyPairSync("ec", { namedCurve: "P-256" });
  const exported = pair.publicKey.export({ format: "jwk" });
  return { kid, alg, privateKey: pair.privateKey, jwk: { ...exported, kid, alg } };
}

function signIdToken(key: TestKey, payload: Readonly<Record<string, unknown>>): string {
  const header = base64url(JSON.stringify({ alg: key.alg, kid: key.kid, typ: "JWT" }));
  const body = base64url(JSON.stringify(payload));
  const signing = `${header}.${body}`;
  const signer = createSign(key.alg === "RS256" ? "RSA-SHA256" : "SHA256");
  signer.update(signing);
  signer.end();
  const signature =
    key.alg === "RS256" ? signer.sign(key.privateKey) : signer.sign({ key: key.privateKey, dsaEncoding: "ieee-p1363" });
  return `${signing}.${signature.toString("base64url")}`;
}

function base64url(value: string): string {
  return Buffer.from(value).toString("base64url");
}

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sign-in-test-"));
  directories.push(directory);
  return directory;
}

type Mode = "ok" | "no-scope" | "bad-nonce" | "invalid_grant" | "network";

function createIssuer(key: TestKey) {
  let authorize = "";
  let mode: Mode = "ok";
  let hold = false;
  let releaseHold: (() => void) | undefined;
  let gate = Promise.resolve();
  const presented: string[] = [];
  const forms: string[] = [];
  let tokenPosts = 0;
  let lastIdToken = "";
  const fetchImpl: FetchLike = async (input, init) => {
    const url = urlOf(input);
    if (url.startsWith(`${ISSUER}/.well-known/openid-configuration`)) {
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/api/accounts/authorize`,
        token_endpoint: `${ISSUER}/api/accounts/oauth/token`,
        jwks_uri: `${ISSUER}/jwks`,
      });
    }
    if (url.startsWith(`${ISSUER}/jwks`)) return json({ keys: [key.jwk] });
    if (init?.method === "POST") {
      const body = typeof init.body === "string" ? init.body : "";
      forms.push(body);
      const params = new URLSearchParams(body);
      if (params.get("grant_type") === "refresh_token") {
        const refresh = params.get("refresh_token") ?? "";
        presented.push(refresh);
        tokenPosts += 1;
        if (hold) await gate;
        if (mode === "network") throw new Error("socket down");
        if (mode === "invalid_grant") return json({ error: "invalid_grant" }, 400);
        if (refresh !== REFRESH) return json({ error: "refresh_token_reused" }, 400);
        return json({
          access_token: NEW_ACCESS,
          refresh_token: NEW_REFRESH,
          expires_in: 3600,
          token_type: "Bearer",
          scope: SHARING,
        });
      }
      const nonce = authorize.length === 0 ? "" : (new URL(authorize).searchParams.get("nonce") ?? "");
      const token = signIdToken(key, {
        iss: ISSUER,
        aud: ISSUED,
        sub: SUBJECT,
        iat: 1_700_000_000,
        exp: Math.floor(Date.now() / 1000) + 3_600,
        nonce: mode === "bad-nonce" ? "not-the-nonce" : nonce,
        email: "hidden@example.com",
      });
      lastIdToken = token;
      return json({
        access_token: ACCESS,
        refresh_token: REFRESH,
        id_token: token,
        expires_in: 3600,
        token_type: "Bearer",
        scope: mode === "no-scope" ? "openid profile email" : SHARING,
      });
    }
    return json({ error: "no" }, 404);
  };
  return {
    fetch: fetchImpl,
    forms,
    presented,
    get tokenPosts() {
      return tokenPosts;
    },
    get lastIdToken() {
      return lastIdToken;
    },
    setAuthorize(url: string) {
      authorize = url;
    },
    authorizeUrl() {
      return authorize;
    },
    setMode(next: Mode) {
      mode = next;
    },
    armHold() {
      hold = true;
      gate = new Promise((resolve) => {
        releaseHold = resolve;
      });
    },
    release() {
      releaseHold?.();
    },
  };
}

function urlOf(input: Parameters<FetchLike>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function callbackFor(authorize: string, query: Record<string, string>): string {
  const parsed = new URL(authorize);
  const redirect = parsed.searchParams.get("redirect_uri");
  if (redirect === null) throw new Error("the authorize URL has no redirect");
  const url = new URL(redirect);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.toString();
}

async function signIn(
  issuer: ReturnType<typeof createIssuer>,
  extra: { readonly clientId?: string; readonly hostId?: string; readonly query?: Record<string, string> } = {},
) {
  let authorize = "";
  const credential = await signInWithChatGpt({
    fetch: issuer.fetch,
    issuer: ISSUER,
    hostId: extra.hostId ?? HOST,
    ...(extra.clientId === undefined ? {} : { clientId: extra.clientId }),
    now: new Date(),
    open: (url) => {
      authorize = url;
      issuer.setAuthorize(url);
      return false;
    },
    readPaste: () => {
      const state = new URL(authorize).searchParams.get("state") ?? "";
      return callbackFor(authorize, { code: "test-code", state, client_id: ISSUED, ...extra.query });
    },
  });
  return { credential, authorize };
}

describe("ChatGPT sign-in", () => {
  const key = testKey("RS256", "kid-test");

  it("saves the issued client id and writes no token", async () => {
    const dataDir = await tempDirectory();
    const hostId = await readOrCreateHostId(join(dataDir, SIGNIN_HOST_ID_FILENAME));
    const issuer = createIssuer(key);
    const { credential, authorize } = await signIn(issuer, { hostId });
    const url = new URL(authorize);
    expect(url.searchParams.get("client_id")).toBe("dynamic_agent_client");
    expect(url.searchParams.get("agent_name_hint")).toBe("Maru");
    expect(url.searchParams.get("ext_agent_host_id")).toBe(hostId);
    expect(url.searchParams.get("id_token_hint")).toBeNull();
    expect(credential.clientId).toBe(ISSUED);
    expect(credential.clientId).not.toBe("dynamic_agent_client");
    expect(issuer.forms.some((form) => form.includes("client_secret"))).toBe(false);
    expect(issuer.forms.some((form) => form.includes(encodeURIComponent(ISSUED)))).toBe(true);
    expect(issuer.forms.some((form) => form.includes("dynamic_agent_client"))).toBe(false);
    const tree = (await treeBytes(dataDir)).toString("latin1");
    expect(tree).not.toContain(ACCESS);
    expect(tree).not.toContain(REFRESH);
    expect(tree).not.toContain(issuer.lastIdToken);
    expect(await readdir(dataDir)).toEqual([SIGNIN_HOST_ID_FILENAME]);
  });

  it("refuses a missing sharing scope, a bad state, a bad nonce, and a mismatched client id", async () => {
    const issuer = createIssuer(key);
    issuer.setMode("no-scope");
    await expect(signIn(issuer)).rejects.toMatchObject({ name: "ChatGptSignInError", code: "scope" });
    issuer.setMode("ok");
    await expect(signIn(issuer, { query: { state: "wrong-state" } })).rejects.toMatchObject({ code: "state" });
    issuer.setMode("bad-nonce");
    await expect(signIn(issuer)).rejects.toBeInstanceOf(ChatGptSignInError);
    issuer.setMode("ok");
    await expect(signIn(issuer, { clientId: ISSUED, query: { client_id: OTHER } })).rejects.toMatchObject({
      code: "client",
    });
  });

  it("reuses an issued client id without the registration hint", async () => {
    const issuer = createIssuer(key);
    const { authorize } = await signIn(issuer, { clientId: ISSUED, query: { client_id: ISSUED } });
    const url = new URL(authorize);
    expect(url.searchParams.get("client_id")).toBe(ISSUED);
    expect(url.searchParams.has("agent_name_hint")).toBe(false);
  });
});

async function treeBytes(dir: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const target = join(dir, entry.name);
    if (entry.isDirectory()) chunks.push(await treeBytes(target));
    else if (entry.isFile()) chunks.push(await readFile(target));
  }
  return Buffer.concat(chunks);
}
