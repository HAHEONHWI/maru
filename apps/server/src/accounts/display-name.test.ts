import { describe, expect, it } from "vitest";
import { derivedAccountLabel, unsignedSignIn } from "./display-name.js";

describe("derived account label", () => {
  it("uses the provider name when the caller omits a label", () => {
    expect(derivedAccountLabel("anthropic")).toBe("Anthropic");
    expect(derivedAccountLabel("openai-compatible")).toBe("OpenAI-compatible");
    expect(derivedAccountLabel("claude")).toBe("Claude");
    expect(derivedAccountLabel("chatgpt")).toBe("ChatGPT");
    expect(derivedAccountLabel("copilot")).toBe("GitHub Copilot");
    expect(derivedAccountLabel("unknown-provider")).toBe("Account");
  });
});

describe("sign-in without a label", () => {
  it("starts ChatGPT when the account is missing", () => {
    expect(unsignedSignIn(undefined, undefined)).toEqual({ kind: "chatgpt", label: "ChatGPT" });
  });

  it("keeps an existing ChatGPT label and refuses an API key", () => {
    expect(unsignedSignIn("chatgpt", "alex@example.com")).toEqual({ kind: "chatgpt", label: "alex@example.com" });
    expect(unsignedSignIn("api-key", "Anthropic")).toEqual({ kind: "api-key" });
    expect(unsignedSignIn("subscription", "Claude Pro")).toEqual({ kind: "claude" });
  });
});
