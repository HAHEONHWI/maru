import { describe, expect, it } from "vitest";
import { parsePrimaryArgs, parseReach } from "./primary.js";

describe("maru primary", () => {
  it("reads a device and an optional reach", () => {
    expect(parsePrimaryArgs(["check", "test-box"])).toEqual({
      action: "check",
      device: "test-box",
    });
    expect(
      parsePrimaryArgs(["check", "test-box", "--reach", "ssh:test-box:9000"]),
    ).toEqual({
      action: "check",
      device: "test-box",
      reach: { kind: "ssh", host: "test-box", port: 9000 },
    });
    expect(parsePrimaryArgs(["status"])).toEqual({ action: "status" });
  });

  it("reads a reach as a URL or an ssh host with the default port", () => {
    expect(parseReach("wss://maru.example.com")).toEqual({
      kind: "address",
      url: "wss://maru.example.com",
    });
    expect(parseReach("ssh:test-box")).toEqual({
      kind: "ssh",
      host: "test-box",
      port: 8787,
    });
  });

  it("refuses a malformed command or reach", () => {
    expect(() => parsePrimaryArgs(["check"])).toThrow("usage");
    expect(() => parsePrimaryArgs(["status", "x"])).toThrow(
      "takes no arguments",
    );
    expect(() => parsePrimaryArgs(["move", "test-box"])).toThrow("usage");
    expect(() => parsePrimaryArgs(["check", "test-box", "--reach"])).toThrow(
      "usage",
    );
    expect(() => parseReach("https://maru.example.com")).toThrow(
      "is not a reach",
    );
    expect(() => parseReach("ssh:test-box:70000")).toThrow("is not a reach");
  });
});
