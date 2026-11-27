import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { request as httpRequest } from "node:http";
import { describe, expect, it } from "vitest";
import {
  OAuthError,
  REGISTRATION_SENTINEL,
  checkState,
  createNonce,
  createPkce,
  createState,
  issuedClientId,
  listenLoopback,
  parseRedirectUrl,
  verifyIdToken,
} from "./index.js";

describe("pkce and state", () => {
  it("builds an S256 challenge without padding", () => {
    const pkce = createPkce();
    const challenge = createHash("sha256").update(pkce.verifier).digest("base64url");
    expect(pkce.challenge).toBe(challenge);
    expect(pkce.verifier).not.toContain("=");
    expect(pkce.challenge).not.toContain("=");
    expect(createState()).not.toBe(createState());
    expect(createNonce()).not.toContain("=");
  });
});

describe("redirect urls", () => {
  const expected = "http://127.0.0.1:8787/auth/callback";

  it("accepts only the loopback callback", () => {
    const url = parseRedirectUrl(`${expected}?code=test-code&state=abc`, expected);
    expect(url.searchParams.get("code")).toBe("test-code");
    expect(() => parseRedirectUrl("http://localhost:8787/auth/callback?code=1", expected)).toThrow(OAuthError);
    expect(() => parseRedirectUrl("https://127.0.0.1:8787/auth/callback?code=1", expected)).toThrow(OAuthError);
    expect(() => parseRedirectUrl("http://127.0.0.1:9/auth/callback?code=1", expected)).toThrow(OAuthError);
    expect(() => parseRedirectUrl("http://user:pass@127.0.0.1:8787/auth/callback", expected)).toThrow(OAuthError);
  });

  it("rejects a state that does not match", () => {
    expect(() => {
      checkState("expected-state", "other-state");
    }).toThrow(OAuthError);
    try {
      checkState("expected-state", "other-state");
    } catch (error) {
      expect(error).toBeInstanceOf(OAuthError);
      expect(error instanceof OAuthError ? error.code : "").toBe("state");
    }
    expect(() => {
      checkState("expected-state", "expected-state");
    }).not.toThrow();
  });
});

describe("issued client ids", () => {
  it("keeps an issued id and never the registration sentinel", () => {
    expect(issuedClientId({ pendingClientId: REGISTRATION_SENTINEL, returnedClientId: "issued-1" })).toBe("issued-1");
    expect(issuedClientId({ pendingClientId: "issued-1" })).toBe("issued-1");
    expect(issuedClientId({ pendingClientId: "issued-1", returnedClientId: "issued-1" })).toBe("issued-1");
    expect(() => issuedClientId({ pendingClientId: REGISTRATION_SENTINEL })).toThrow(OAuthError);
    expect(() => issuedClientId({ pendingClientId: "issued-1", returnedClientId: "issued-2" })).toThrow(OAuthError);
    expect(issuedClientId({ pendingClientId: REGISTRATION_SENTINEL, returnedClientId: "issued-1" })).not.toBe(REGISTRATION_SENTINEL);
  });
});

describe("loopback callback", () => {
  it("answers a callback without echoing the code, and accepts a paste or access_denied", async () => {
    const callback = await listenLoopback({
      path: "/auth/callback",
      timeoutMs: 2_000,
      open: async (redirectUri) => {
        const page = await getText(`${redirectUri}?code=test-code&state=abc`);
        expect(page.status).toBe(200);
        expect(page.body).toContain("You can close this window.");
        expect(page.body).not.toContain("test-code");
        expect(redirectUri.startsWith("http://127.0.0.1:")).toBe(true);
        return true;
      },
    });
    expect(callback.params).toEqual({ code: "test-code", state: "abc" });

    const pastedCallback = await withPaste("code=pasted-code&state=pasted");
    expect(pastedCallback.params).toEqual({ code: "pasted-code", state: "pasted" });
    const denied = await withPaste("error=access_denied&state=pasted");
    expect(denied.params.error).toBe("access_denied");
    expect(denied.params.code).toBeUndefined();
  });
});

function withPaste(query: string): ReturnType<typeof listenLoopback> {
  let redirect = "";
  return listenLoopback({
    path: "/auth/callback",
    timeoutMs: 2_000,
    open: (redirectUri) => {
      redirect = redirectUri;
      return false;
    },
    readPaste: () => {
      const url = new URL(redirect);
      const extra = new URLSearchParams(query);
      extra.forEach((value, key) => {
        url.searchParams.set(key, value);
      });
      return Promise.resolve(url.toString());
    },
  });
}

function getText(url: string): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("ID tokens without a key id", () => {
  const now = new Date(1_700_000_100_000);
  const payload = { iss: "https://issuer.example.com", aud: "client-a", sub: "subject-a", iat: 1_700_000_000, exp: 1_700_003_600 };

  function rsaKey(kid: string) {
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    return { privateKey: pair.privateKey, jwk: { ...pair.publicKey.export({ format: "jwk" }), kid, alg: "RS256" } };
  }

  function sign(privateKey: ReturnType<typeof rsaKey>["privateKey"]): string {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${body}`);
    signer.end();
    return `${header}.${body}.${signer.sign(privateKey).toString("base64url")}`;
  }

  it("tries every published key and still refuses a token no key signed", () => {
    const signing = rsaKey("kid-a");
    const other = rsaKey("kid-b");
    const options = { issuer: payload.iss, audience: payload.aud, now };
    expect(verifyIdToken(sign(signing.privateKey), { ...options, keys: [other.jwk, signing.jwk] }).sub).toBe("subject-a");
    expect(() => verifyIdToken(sign(signing.privateKey), { ...options, keys: [other.jwk] })).toThrow(
      "the ID token signature is not valid",
    );
    expect(() => verifyIdToken(sign(signing.privateKey), { ...options, keys: [] })).toThrow(
      "the ID token key is not published",
    );
  });
});
