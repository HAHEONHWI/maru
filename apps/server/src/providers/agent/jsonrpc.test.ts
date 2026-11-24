import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { Peer } from "./jsonrpc.js";

const ASK = `${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ask", params: {} })}\n`;

describe("jsonrpc peer", () => {
  it("rejects a request when the other process is already gone", async () => {
    const child = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: ["pipe", "pipe", "ignore"] });
    await once(child, "exit");
    const peer = new Peer(child.stdout, child.stdin);
    await expect(peer.request("ping", {})).rejects.toThrow();
    child.stdin.destroy();
    child.stdout.destroy();
  });

  it("treats EPIPE while an answer is pending as the agent having exited", async () => {
    await withCrashes(async (crashes) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const held = heldAnswer();
      const peer = new Peer(input, output, { request: () => held.onRequest() });
      const pending = peer.request("later", {});
      input.write(ASK);
      await held.asked;
      output.emit("error", epipe());
      held.release();
      await expect(pending).rejects.toThrow("the agent exited");
      await expect(peer.request("ping", {})).rejects.toThrow("the agent exited");
      await flush();
      expect(crashes).toEqual([]);
      input.destroy();
      output.destroy();
    });
  });

  it("treats an EPIPE re-emitted by readline as the agent having exited", async () => {
    await withCrashes(async (crashes) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const held = heldAnswer();
      const peer = new Peer(input, output, { request: () => held.onRequest() });
      const pending = peer.request("later", {});
      input.write(ASK);
      await held.asked;
      input.emit("error", epipe());
      held.release();
      await expect(pending).rejects.toThrow("the agent exited");
      await flush();
      expect(crashes).toEqual([]);
      input.destroy();
      output.destroy();
    });
  });

  it("does not crash when the agent is killed while an answer is pending", async () => {
    await withCrashes(async (crashes) => {
      const script = [
        "process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ask', params: {} }) + '\\n');",
        "setInterval(() => undefined, 1000);",
      ].join("");
      const child = spawn(process.execPath, ["-e", script], { stdio: ["pipe", "pipe", "ignore"] });
      const held = heldAnswer();
      const peer = new Peer(child.stdout, child.stdin, { request: () => held.onRequest() });
      const pending = peer.request("later", {}).then(
        () => new Error("the request should reject"),
        (error: unknown) => (error instanceof Error ? error : new Error("the request failed")),
      );
      try {
        await held.asked;
        child.kill("SIGKILL");
        await once(child, "exit");
        held.release();
        expect((await pending).message).toMatch(/the agent exited|closed the stream|the stream is closed/);
        await expect(peer.request("ping", {})).rejects.toThrow(/the agent exited|closed the stream|the stream is closed/);
        await flush();
        expect(crashes).toEqual([]);
      } finally {
        endChild(child);
      }
    });
  });
});

function epipe(): Error {
  return Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
}

function heldAnswer(): { onRequest: () => Promise<{ ok: boolean }>; asked: Promise<void>; release: () => void } {
  let release = (): void => undefined;
  let markAsked = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saw = new Promise<void>((resolve) => {
    markAsked = resolve;
  });
  return {
    onRequest: () => {
      markAsked();
      return gate.then(() => ({ ok: true }));
    },
    asked: waitForAsk(saw),
    release,
  };
}

function waitForAsk(saw: Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("the peer never saw the request"));
    }, 5_000);
    void saw.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        reject(new Error("the peer never saw the request"));
      },
    );
  });
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

async function withCrashes(body: (crashes: unknown[]) => Promise<void>): Promise<void> {
  const crashes: unknown[] = [];
  const onRejection = (error: unknown): void => {
    crashes.push(error);
  };
  const onException = (error: unknown): void => {
    crashes.push(error);
  };
  process.on("unhandledRejection", onRejection);
  process.on("uncaughtException", onException);
  try {
    await body(crashes);
  } finally {
    process.off("unhandledRejection", onRejection);
    process.off("uncaughtException", onException);
  }
}

function endChild(child: ChildProcess): void {
  child.stdout?.destroy();
  child.stdin?.destroy();
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
