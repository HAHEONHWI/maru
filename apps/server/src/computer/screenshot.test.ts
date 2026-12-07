import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cuaRunner, type CuaDriverRoute } from "../desktop/cua-bundled.js";
import { parseCuaReply } from "../desktop/mac-reply.js";
import { spawnRunner, type CommandRunner } from "../desktop/runner.js";
import { createMacComputer } from "./device.js";

const CUA = (name: string): string => readFileSync(new URL(`./fixtures/cua-driver-0.62.1/${name}`, import.meta.url), "utf8");
const BUNDLED = "/Applications/Maru.app/Contents/Resources/cua-driver/cua-driver";
const BUNDLED_ROUTE: CuaDriverRoute = {
  source: () => Promise.resolve({ kind: "bundled", path: BUNDLED }),
  socket: () => Promise.resolve("/home/test-box/.maru/cua-driver.sock"),
};

function largePng(bytes: number): string {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(bytes, 9)]).toString("base64");
}

function embeddedCall(png: string, seen: string[][]): CommandRunner {
  const reply = JSON.stringify(
    { pid: 42, window_id: 7, screenshot_width: 1366, screenshot_height: 858, screenshot_frame_valid: true, screenshot_png_b64: png, screenshot_mime_type: "image/png" },
    null,
    2,
  );
  return (command, args) => {
    seen.push([command, ...args]);
    if (args.includes("--version")) return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n", stderr: "" });
    if (args.includes("check_permissions")) {
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          accessibility: true,
          screen_recording: true,
          source: { attribution: "host", host_bundle_id: "com.chaeyn.maru.server", responsible_bundle_id: "com.chaeyn.maru.server" },
        }),
        stderr: "",
      });
    }
    if (command === "/usr/bin/env" && args.includes("call")) return Promise.resolve({ code: 0, stdout: reply, stderr: "" });
    return Promise.resolve({ code: 0, stdout: "", stderr: "" });
  };
}

describe("mac_screenshot on the bundled embedded route (cua-driver 0.62.1)", () => {
  it("returns a 6 MB pretty-printed screenshot reply in full, sent over call --socket", async () => {
    const png = largePng(4_500_000);
    const seen: string[][] = [];
    const mac = createMacComputer({ platform: "darwin", run: cuaRunner(embeddedCall(png, seen), BUNDLED_ROUTE) });
    const chunks: string[] = [];
    const reply = await mac.call("mac_screenshot", { pid: 42, window_id: 7 }, (chunk) => chunks.push(chunk));
    expect(reply).toEqual({ ok: true, text: "window screenshot", image: "image/png" });
    expect(chunks.join("")).toBe(png);
    const call = seen.find((entry) => entry.includes("get_window_state"));
    expect(call?.slice(0, 5)).toEqual(["/usr/bin/env", "CUA_DRIVER_EMBEDDED=1", "CUA_DRIVER_HOST_BUNDLE_ID=com.chaeyn.maru.server", BUNDLED, "call"]);
    expect(call?.slice(5)).toEqual(["--socket", "/home/test-box/.maru/cua-driver.sock", "get_window_state"]);
    const check = seen.find((entry) => entry.includes("check_permissions"));
    expect(check?.slice(0, 5)).toEqual(["/usr/bin/env", "CUA_DRIVER_EMBEDDED=1", "CUA_DRIVER_HOST_BUNDLE_ID=com.chaeyn.maru.server", BUNDLED, "call"]);
    expect(check?.slice(5)).toEqual(["--socket", "/home/test-box/.maru/cua-driver.sock", "check_permissions"]);
  });

  it("the process runner keeps an 8 MB stdout whole", async () => {
    const script = "process.stdout.write(JSON.stringify({screenshot_png_b64:'A'.repeat(8_000_000)},null,2))";
    const ran = await spawnRunner("node", ["-e", script]);
    expect(ran.code).toBe(0);
    expect((JSON.parse(ran.stdout) as { screenshot_png_b64: string }).screenshot_png_b64.length).toBe(8_000_000);
  });

  it("reads an image that arrives as an MCP image content block", () => {
    const png = largePng(2_000);
    const stdout = JSON.stringify({ content: [{ type: "text", text: "window_id=7" }, { type: "image", mimeType: "image/png", data: png }] });
    expect(parseCuaReply("screenshot", stdout, 0)).toMatchObject({ ok: true, imageBase64: png });
  });

  it("gives cua-driver's own reason when the tree came back without a screenshot", async () => {
    const stdout = CUA("screenshot-capture-unavailable.json");
    const reply = parseCuaReply("screenshot", stdout, 0);
    expect(reply.ok).toBe(false);
    expect(reply.text).toBe(
      "px_capture_unavailable: ScreenCaptureKit returned no frame for the window re-snapshot the window after capture permission/state recovers",
    );
    const run: CommandRunner = (_command, args) => {
      if (args.includes("--version")) return Promise.resolve({ code: 0, stdout: "cua-driver 0.62.1\n", stderr: "" });
      if (args.includes("check_permissions")) return Promise.resolve({ code: 0, stdout: JSON.stringify({ accessibility: true, screen_recording: true }), stderr: "" });
      return Promise.resolve({ code: 0, stdout, stderr: "" });
    };
    const mac = createMacComputer({ platform: "darwin", run: cuaRunner(run, BUNDLED_ROUTE) });
    expect(await mac.call("mac_screenshot", { pid: 42, window_id: 7 })).toEqual({ ok: false, text: reply.text, image: null });
  });

  it("names the reply's fields and size when there is no screenshot and no reason", () => {
    const stdout = JSON.stringify({ pid: 42, window_id: 7, tree_markdown: "- [0] AXWindow" });
    const text = parseCuaReply("screenshot", stdout, 0).text;
    expect(text).toBe(`cua-driver answered without a screenshot (${String(stdout.length)} bytes; fields: pid, window_id, tree_markdown).`);
    expect(parseCuaReply("screenshot", "", 1).text).toBe("cua-driver failed");
  });
});
