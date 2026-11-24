import { describe, expect, it } from "vitest";
import { ACP_ENGINES, acpAuthMethod, engineAuthSettingKey } from "./acp-engines.js";

describe("Antigravity engine flags", () => {
  it("authenticates with oauth-personal and stays awake after the reply", () => {
    expect(ACP_ENGINES.antigravity).toMatchObject({
      authMethod: "oauth-personal",
      authMethods: ["oauth-personal", "oauth-business", "gemini-api-key", "agent-platform"],
      detachedRequests: true,
      continueAfterSettle: true,
      deferWhileBackground: true,
      replyEndsWithUsage: true,
      usageOmitsCachedReads: true,
      runningToolTitles: true,
    });
    expect(ACP_ENGINES.grok.detachedRequests).toBeUndefined();
    expect(ACP_ENGINES.cursor.authMethod).toBe("cursor_login");
  });
});

describe("acpAuthMethod", () => {
  const entry = ACP_ENGINES.antigravity;

  it("prefers the device setting, then the account setting, then the entry default", () => {
    expect(engineAuthSettingKey("antigravity")).toBe("engine.antigravity.auth");
    expect(engineAuthSettingKey("antigravity", "dev-1")).toBe("engine.antigravity.auth.dev-1");
    expect(acpAuthMethod(entry, { account: "oauth-business", device: "gemini-api-key" })).toBe("gemini-api-key");
    expect(acpAuthMethod(entry, { account: "agent-platform", device: "nope" })).toBe("agent-platform");
    expect(acpAuthMethod(entry, { account: "nope", device: "" })).toBe("oauth-personal");
    expect(acpAuthMethod(ACP_ENGINES.cursor, { account: "oauth-personal", device: "oauth-business" })).toBe("cursor_login");
  });
});
