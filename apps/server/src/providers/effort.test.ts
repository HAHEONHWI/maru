import { describe, expect, it } from "vitest";
import { buildRequest } from "./request.js";

const request = {
  model: "claude-opus-4-6",
  messages: [{ role: "user" as const, text: "Hello" }],
};

describe("provider effort", () => {
  it("omits effort unless the caller set one", () => {
    expect(buildRequest("messages", request).body).not.toHaveProperty("output_config");
    expect(buildRequest("responses", request).body).not.toHaveProperty("reasoning");
    expect(buildRequest("chat-completions", request).body).not.toHaveProperty("reasoning_effort");
  });

  it("sends the effort the task model stored", () => {
    const withEffort = { ...request, effort: "medium" };
    expect(buildRequest("messages", withEffort).body.output_config).toEqual({ effort: "medium" });
    expect(buildRequest("responses", withEffort).body.reasoning).toEqual({ effort: "medium" });
    expect(buildRequest("chat-completions", withEffort).body.reasoning_effort).toBe("medium");
  });
});
