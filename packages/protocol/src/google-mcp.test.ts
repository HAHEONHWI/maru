import { describe, expect, it } from "vitest";
import {
  GOOGLE_GATEWAY_PLACEHOLDER,
  GOOGLE_MCP_ENABLED,
  gatewayResource,
  googleMcpEnabled,
  parseGatewayUrl,
  placeholderProduct,
} from "./google-mcp.js";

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

describe("Google gateway URLs", () => {
  it("reads a gateway origin and refuses anything else", () => {
    expect(parseGatewayUrl("https://gateway.example.com")).toBe("https://gateway.example.com");
    expect(parseGatewayUrl(" https://gateway.example.com/ ")).toBe("https://gateway.example.com");
    expect(parseGatewayUrl("https://gateway.example.com/mcp/gmail")).toBe("https://gateway.example.com");
    expect(parseGatewayUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
    for (const bad of [
      "",
      "gateway.example.com",
      "http://gateway.example.com",
      "https://gateway.example.com/other",
      "https://gateway.example.com/?next=1",
      "https://user@gateway.example.com",
      "ftp://gateway.example.com",
      "https://gateway.invalid",
      "https://gateway.example.com:99999/x",
      "https://gateway..example.com",
    ]) {
      expect(parseGatewayUrl(bad)).toBeNull();
    }
  });

  it("names the product of a placeholder connector", () => {
    expect(placeholderProduct(`${GOOGLE_GATEWAY_PLACEHOLDER}/mcp/drive`)).toBe("drive");
    expect(placeholderProduct("https://gateway.example.com/mcp/drive")).toBeNull();
    expect(placeholderProduct(`${GOOGLE_GATEWAY_PLACEHOLDER}/mcp/photos`)).toBeNull();
    expect(gatewayResource("https://gateway.example.com", "calendar")).toBe("https://gateway.example.com/mcp/calendar");
  });
});
