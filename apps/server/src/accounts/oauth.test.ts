import { describe, expect, it } from "vitest";
import { signIdToken, testKey } from "./jwt.test-util.js";
import { OAuthError, verifyIdToken } from "./oauth.js";

const ISSUER = "https://issuer.example";

describe("id tokens", () => {
  const now = new Date("2026-11-19T00:00:00.000Z");
  const exp = Math.floor(now.getTime() / 1000) + 600;
  const iat = Math.floor(now.getTime() / 1000);

  it("verifies RS256 and ES256 and drops the email", () => {
    for (const alg of ["RS256", "ES256"] as const) {
      const key = testKey(alg, `kid-${alg}`);
      const token = signIdToken(key, {
        iss: ISSUER,
        aud: ["client-1", "other"],
        sub: "subject-1",
        exp,
        iat,
        nonce: "nonce-1",
        email: "hidden@example.com",
      });
      const claims = verifyIdToken(token, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", nonce: "nonce-1", now });
      expect(claims).toEqual({ sub: "subject-1", iss: ISSUER, aud: "client-1", exp, iat, nonce: "nonce-1" });
      expect(JSON.stringify(claims)).not.toContain("hidden@example.com");
    }
  });

  it("rejects none, an unknown key, a bad issuer, audience, expiry, and nonce", () => {
    const key = testKey("RS256", "kid-rsa");
    const header = Buffer.from(JSON.stringify({ alg: "none", kid: "kid-rsa" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ iss: ISSUER, aud: "client-1", sub: "subject-1", exp, iat })).toString("base64url");
    expect(() => verifyIdToken(`${header}.${body}.`, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", now })).toThrow(OAuthError);
    const other = testKey("RS256", "kid-other");
    const foreign = signIdToken(other, { iss: ISSUER, aud: "client-1", sub: "subject-1", exp, iat });
    expect(() => verifyIdToken(foreign, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", now })).toThrow(/key/);
    const wrongIss = signIdToken(key, { iss: "https://other.example", aud: "client-1", sub: "subject-1", exp, iat });
    expect(() => verifyIdToken(wrongIss, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", now })).toThrow(/issuer/);
    const wrongAud = signIdToken(key, { iss: ISSUER, aud: "other", sub: "subject-1", exp, iat });
    expect(() => verifyIdToken(wrongAud, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", now })).toThrow(/audience/);
    const expired = signIdToken(key, { iss: ISSUER, aud: "client-1", sub: "subject-1", exp: iat - 120, iat });
    expect(() => verifyIdToken(expired, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", now })).toThrow(/expired/);
    const nonce = signIdToken(key, { iss: ISSUER, aud: "client-1", sub: "subject-1", exp, iat, nonce: "nope" });
    expect(() => verifyIdToken(nonce, { keys: [key.jwk], issuer: ISSUER, audience: "client-1", nonce: "nonce-1", now })).toThrow(/nonce/);
  });
});
