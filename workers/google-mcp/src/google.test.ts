import { describe, expect, it } from "vitest";
import { SCOPES } from "../../../catalog/google/server/tools.mjs";
import { exchangeGoogleCode, googleAuthorizeUrl, GoogleAuthError, refreshGoogle } from "./google.js";
import { testEnv, TEST_GOOGLE } from "./serve.test-util.js";

describe("Google OAuth client", () => {
  it("asks Google only for the product scopes", () => {
    const { env } = testEnv();
    const url = new URL(googleAuthorizeUrl(env, "gmail", "state-1"));
    expect(url.host).toBe("accounts.example");
    expect(url.searchParams.get("redirect_uri")).toBe(`${env.issuer}/callback`);
    expect(url.searchParams.get("prompt")).toBe("select_account consent");
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("access_type")).toBe("offline");
    const scopes = url.searchParams.get("scope")?.split(" ") ?? [];
    expect(scopes).toEqual([...SCOPES.gmail]);
    expect(scopes).not.toContain("https://mail.google.com/");
    expect(scopes).not.toContain("https://www.googleapis.com/auth/gmail.modify");
  });

  it("talks only to the configured token host", async () => {
    const seen: string[] = [];
    const { env } = testEnv({
      fetchImpl: (input) => {
        const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
        const host = new URL(url).host;
        if (host !== "oauth2.example") return Promise.reject(new Error(`refusing ${host}`));
        seen.push(url);
        if (url.endsWith("/token")) {
          return Promise.resolve(
            Response.json({
              access_token: TEST_GOOGLE.access,
              refresh_token: TEST_GOOGLE.refresh,
              expires_in: 3600,
              token_type: "Bearer",
            }),
          );
        }
        return Promise.resolve(Response.json({ email: TEST_GOOGLE.email, email_verified: true }));
      },
    });
    const props = await exchangeGoogleCode(env, TEST_GOOGLE.code, "calendar");
    expect(props.email).toBe(TEST_GOOGLE.email);
    expect(props.accessToken).toBe(TEST_GOOGLE.access);
    expect(seen).toEqual([env.tokenUrl, env.userInfoUrl]);

    seen.length = 0;
    const { env: failing } = testEnv({
      fetchImpl: () => Promise.resolve(Response.json({ error: "invalid_grant" }, { status: 400 })),
    });
    await expect(refreshGoogle(failing, props)).rejects.toBeInstanceOf(GoogleAuthError);
    await expect(refreshGoogle(failing, props)).rejects.toMatchObject({ kind: "invalid_grant" });
  });
});
