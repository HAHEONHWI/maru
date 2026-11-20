import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { Peer } from "./jsonrpc.js";

describe("jsonrpc peer", () => {
  it("rejects a request when the other process is already gone", async () => {
    const child = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: ["pipe", "pipe", "ignore"] });
    await once(child, "exit");
    const peer = new Peer(child.stdout, child.stdin);
    await expect(peer.request("ping", {})).rejects.toThrow();
    child.stdin.destroy();
    child.stdout.destroy();
  });
});
