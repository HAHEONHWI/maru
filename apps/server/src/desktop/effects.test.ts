import { describe, expect, it } from "vitest";
import { desktopCallEffect } from "./effects.js";

describe("desktop outbound actions", () => {
  it("asks when the action would send, pay, delete, or post", () => {
    expect(desktopCallEffect("type", { text: "please pay the invoice" })).toBe("send");
    expect(desktopCallEffect("desktop_click", { name: "Send" })).toBe("send");
    expect(desktopCallEffect("act", { text: "hello" })).toBeNull();
    expect(desktopCallEffect("shell", { command: "rm report.odt" })).toBe("send");
    expect(desktopCallEffect("shell", { command: "ls /home/desktop" })).toBeNull();
    expect(desktopCallEffect("snapshot", { text: "delete" })).toBeNull();
  });

  it("asks when a task in plain words would send, publish, or pay", () => {
    expect(desktopCallEffect("task", { task: "Publish the draft release" })).toBe("send");
    expect(desktopCallEffect("desktop_task", { task: "pay the open invoice" })).toBe("send");
    expect(desktopCallEffect("task", { task: "read the repository settings page and list the secret names" })).toBeNull();
  });
});
