import { createHash } from "node:crypto";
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
