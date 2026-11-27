import { describe, expect, it } from "vitest";
import { GOOGLE_MCP_ENABLED, googleMcpEnabled } from "./google-mcp.js";

describe("googleMcpEnabled", () => {
  it("is off in this release", () => {
    expect(GOOGLE_MCP_ENABLED).toBe(false);
    expect(googleMcpEnabled({})).toBe(false);
    expect(googleMcpEnabled({ MARU_GOOGLE_MCP: "0" })).toBe(false);
  });

  it("turns on with MARU_GOOGLE_MCP=1", () => {
    expect(googleMcpEnabled({ MARU_GOOGLE_MCP: "1" })).toBe(true);
  });
});
