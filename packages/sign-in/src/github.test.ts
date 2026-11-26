import { describe, expect, it } from "vitest";
import {
  DEFAULT_GITHUB_CLIENT_ID,
  GITHUB_DEVICE_CODE_URL,
  GITHUB_TOKEN_URL,
  OAuthError,
  githubClientId,
  signInGitHubDevice,
  type DeviceCode,
} from "./index.js";

const TOKEN = "gho_synthetic-token-do-not-log";

type Reply = Record<string, unknown>;

function fakeGitHub(replies: readonly Reply[]): {
  readonly fetch: typeof fetch;
  readonly bodies: URLSearchParams[];
  readonly urls: string[];
} {
  const queue = [...replies];
  const bodies: URLSearchParams[] = [];
  const urls: string[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    bodies.push(new URLSearchParams(typeof init?.body === "string" ? init.body : ""));
    if (url === GITHUB_DEVICE_CODE_URL) {
      return Promise.resolve(
        Response.json({
          device_code: "device-1",
          user_code: "ABCD-1234",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 5,
        }),
      );
    }
    if (url !== GITHUB_TOKEN_URL) return Promise.resolve(Response.json({ error: "not_found" }, { status: 404 }));
    return Promise.resolve(Response.json(queue.shift() ?? { error: "authorization_pending" }));
  };
  return { fetch: fetchFn, bodies, urls };
}

function clock(): { readonly now: () => number; readonly sleep: (ms: number) => Promise<void>; readonly slept: number[] } {
  let ms = 1_800_000_000_000;
  const slept: number[] = [];
  return {
    now: () => ms,
    sleep: (wait) => {
      slept.push(wait);
      ms += wait;
      return Promise.resolve();
    },
    slept,
  };
}

describe("GitHub device flow", () => {
  it("has no built-in client id until the owner registers the app", () => {
    expect(DEFAULT_GITHUB_CLIENT_ID).toBe("");
    expect(githubClientId({})).toBeUndefined();
    expect(githubClientId({ MARU_GITHUB_CLIENT_ID: "Iv1.synthetic" })).toBe("Iv1.synthetic");
  });

  it("shows the user code, waits while pending, slows down, and returns the token", async () => {
    const github = fakeGitHub([
      { error: "authorization_pending" },
      { error: "slow_down", interval: 10 },
      { access_token: TOKEN, token_type: "bearer", scope: "repo,read:org" },
    ]);
    const time = clock();
    const shown: DeviceCode[] = [];
    const token = await signInGitHubDevice({
      clientId: "Iv1.synthetic",
      fetch: github.fetch,
      now: time.now,
      sleep: time.sleep,
      show: (code) => {
        shown.push(code);
      },
    });
    expect(shown).toEqual([{ userCode: "ABCD-1234", verificationUri: "https://github.com/login/device", expiresIn: 900 }]);
    expect(token).toEqual({ accessToken: TOKEN, scopes: ["repo", "read:org"] });
    expect(time.slept).toEqual([5000, 5000, 10000]);
    expect(github.bodies[0]?.get("client_id")).toBe("Iv1.synthetic");
    expect(github.bodies[0]?.get("scope")).toBe("repo read:org gist notifications");
    expect(github.bodies[1]?.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
    expect(github.bodies[1]?.get("device_code")).toBe("device-1");
    expect(github.bodies.some((body) => body.has("client_secret"))).toBe(false);
  });

  it("records the expiry of an expiring token", async () => {
    const github = fakeGitHub([{ access_token: TOKEN, scope: "repo", expires_in: 28800 }]);
    const time = clock();
    const token = await signInGitHubDevice({
      clientId: "Iv1.synthetic",
      fetch: github.fetch,
      now: time.now,
      sleep: time.sleep,
      show: () => undefined,
    });
    expect(token.expiresAt).toBe(new Date(time.now() + 28800 * 1000).toISOString());
  });

  it("stops on a denied or expired code", async () => {
    const denied = fakeGitHub([{ error: "access_denied" }]);
    const time = clock();
    await expect(
      signInGitHubDevice({ clientId: "Iv1.synthetic", fetch: denied.fetch, now: time.now, sleep: time.sleep, show: () => undefined }),
    ).rejects.toMatchObject({ name: "OAuthError", code: "token" });
    const expired = fakeGitHub([{ error: "expired_token" }]);
    await expect(
      signInGitHubDevice({ clientId: "Iv1.synthetic", fetch: expired.fetch, now: time.now, sleep: time.sleep, show: () => undefined }),
    ).rejects.toBeInstanceOf(OAuthError);
  });

  it("gives up when the code outlives its expiry while pending", async () => {
    const github = fakeGitHub([]);
    const time = clock();
    await expect(
      signInGitHubDevice({ clientId: "Iv1.synthetic", fetch: github.fetch, now: time.now, sleep: time.sleep, show: () => undefined }),
    ).rejects.toMatchObject({ code: "timeout" });
    expect(github.urls.filter((url) => url === GITHUB_TOKEN_URL).length).toBe(179);
  });

  it("refuses a verification address that is not https", async () => {
    const fetchFn: typeof fetch = () =>
      Promise.resolve(Response.json({ device_code: "d", user_code: "u", verification_uri: "http://example.com/device", interval: 0 }));
    await expect(signInGitHubDevice({ clientId: "Iv1.synthetic", fetch: fetchFn, show: () => undefined })).rejects.toMatchObject({
      code: "redirect",
    });
  });
});
