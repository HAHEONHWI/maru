import { describe, expect, it } from "vitest";
import {
  CF_ACCESS_CLIENT_ID_HEADER,
  CF_ACCESS_CLIENT_SECRET_HEADER,
} from "@openclaw/gateway-client";
import {
  EDGE_ACCESS_REJECTED,
  isCloudflareAccessRejected,
  resolveCloudflareAccessHeaders,
} from "./cloudflare-access.js";

const CREDS = { clientId: "client.access", clientSecret: "secret-value" };

describe("resolveCloudflareAccessHeaders", () => {
  it("builds Access headers only for wss:// non-loopback URLs", () => {
    expect(resolveCloudflareAccessHeaders("wss://gateway.example.com", CREDS)).toEqual({
      [CF_ACCESS_CLIENT_ID_HEADER]: CREDS.clientId,
      [CF_ACCESS_CLIENT_SECRET_HEADER]: CREDS.clientSecret,
    });
    expect(resolveCloudflareAccessHeaders("ws://gateway.example.com", CREDS)).toBeUndefined();
    expect(resolveCloudflareAccessHeaders("wss://127.0.0.1:18789", CREDS)).toBeUndefined();
    expect(resolveCloudflareAccessHeaders("wss://localhost:18789", CREDS)).toBeUndefined();
    expect(resolveCloudflareAccessHeaders("wss://gateway.example.com", undefined)).toBeUndefined();
    expect(
      resolveCloudflareAccessHeaders("wss://gateway.example.com", {
        clientId: "id",
        clientSecret: " ",
      }),
    ).toBeUndefined();
  });
});

describe("isCloudflareAccessRejected", () => {
  const rejected = (details: Record<string, unknown>) =>
    Object.assign(new Error("upgrade rejected"), { details });

  it("detects Access redirects and 401/403 upgrade failures", () => {
    expect(
      isCloudflareAccessRejected(
        rejected({
          reason: "websocket-upgrade-rejected",
          httpStatus: 302,
          location: "https://example.cloudflareaccess.com/cdn-cgi/access/login",
        }),
      ),
    ).toBe(true);
    expect(
      isCloudflareAccessRejected(
        rejected({ reason: "websocket-upgrade-rejected", httpStatus: 401 }),
      ),
    ).toBe(true);
    expect(
      isCloudflareAccessRejected(
        rejected({ reason: "websocket-upgrade-rejected", httpStatus: 403 }),
      ),
    ).toBe(true);
    expect(
      isCloudflareAccessRejected(
        rejected({
          reason: "websocket-upgrade-rejected",
          httpStatus: 302,
          location: "https://example.com/elsewhere",
        }),
      ),
    ).toBe(false);
    expect(
      isCloudflareAccessRejected(
        rejected({ reason: "websocket-upgrade-rejected", httpStatus: 502 }),
      ),
    ).toBe(false);
    expect(isCloudflareAccessRejected(new Error("socket hang up"))).toBe(false);
  });

  it("exports the pause detail code for Access rejection", () => {
    expect(EDGE_ACCESS_REJECTED).toBe("EDGE_ACCESS_REJECTED");
  });
});
