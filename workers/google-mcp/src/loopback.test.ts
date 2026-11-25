import { describe, expect, it } from "vitest";
import { loopbackCallback } from "./loopback.js";

describe("loopbackCallback", () => {
  it("accepts http loopback /oauth/callback on any port", () => {
    expect(loopbackCallback("http://127.0.0.1/oauth/callback")).toBe(true);
    expect(loopbackCallback("http://127.0.0.1:9/oauth/callback")).toBe(true);
    expect(loopbackCallback("http://localhost:4312/oauth/callback")).toBe(true);
  });

  it("refuses anything that is not Maru's loopback callback", () => {
    expect(loopbackCallback("https://127.0.0.1/oauth/callback")).toBe(false);
    expect(loopbackCallback("http://[::1]/oauth/callback")).toBe(false);
    expect(loopbackCallback("https://example.com/oauth/callback")).toBe(false);
    expect(loopbackCallback("http://127.0.0.1/oauth/callback/extra")).toBe(false);
    expect(loopbackCallback("http://127.0.0.1/oauth/callback?next=1")).toBe(false);
    expect(loopbackCallback("http://user:pass@127.0.0.1/oauth/callback")).toBe(false);
  });
});
