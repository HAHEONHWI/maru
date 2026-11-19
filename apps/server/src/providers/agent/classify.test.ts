import { describe, expect, it } from "vitest";
import { Cancelled } from "../types.js";
import { classifyAgent } from "./classify.js";
import { AgentError } from "./error.js";

describe("classify agent", () => {
  it("stops on cancel and does not retry", () => {
    expect(classifyAgent(new Cancelled()).failure).toBe("cancelled");
    expect(classifyAgent(new Cancelled()).action).toBe("stop");
  });

  it("skips an account until sign-in and strips an email", () => {
    const failure = classifyAgent(new AgentError("Authentication required for person@example.com", -32000, null));
    expect(failure.failure).toBe("auth");
    expect(failure.action).toBe("skip");
    expect(failure.skip).toBe("until-fixed");
    expect(failure.message).not.toContain("person@example.com");
    expect(failure.message).toContain("[redacted]");
  });

  it("sorts quota, rate limit, overload, and an unknown model", () => {
    expect(classifyAgent(new Error("usage limit reached")).failure).toBe("quota");
    expect(classifyAgent(new Error("rate limit")).action).toBe("retry");
    expect(classifyAgent(new Error("overloaded")).failure).toBe("overload");
    expect(classifyAgent(new Error("model not found")).action).toBe("skip");
  });

  it("stops a refusal and compacts a long prompt", () => {
    expect(classifyAgent({ stop: "refusal", message: "no" }).action).toBe("stop");
    expect(classifyAgent(new Error("prompt is too long")).action).toBe("compact");
  });

  it("stops at the step limit and does not retry", () => {
    const failure = classifyAgent(new AgentError("invalid request: the step limit was reached", null, null));
    expect(failure.failure).toBe("invalid_request");
    expect(failure.action).toBe("stop");
  });

  it("retries a transport failure and refuses a normal stop", () => {
    expect(classifyAgent(new Error("socket hang up")).failure).toBe("network");
    expect(() => classifyAgent({ stop: "end" })).toThrow(/classify does not apply/);
  });
});
