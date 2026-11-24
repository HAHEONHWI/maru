import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { callMethod } from "../../cli/client.js";
import { startDaemon, type RunningDaemon } from "../../daemon/serve.js";
import { removeTempHomes, tempHome } from "../../daemon/temp-home.test-util.js";
import { DOCUMENTS_CONNECTOR_AUTHOR } from "./session.js";
import { serveDocumentsMcp } from "./stdio.js";

const running: RunningDaemon[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined);
  for (const daemon of running.splice(0)) await daemon.close();
  removeTempHomes();
});

describe("documents MCP over stdio", () => {
  it("runs each tool through maru mcp and stores the connector as the revision author", async () => {
    const { home, dataDir } = tempHome();
    const daemon = await startDaemon({ dataDir, port: 0, home, platform: "linux", stderr: () => undefined });
    running.push(daemon);
    const client = await connectStdio(daemon.socketPath);
    const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["add_to_inbox", "edit_document", "list_documents", "read_document", "search_documents", "write_document"]);

    const plan = await call(client, "write_document", { id: "documentplan", title: "Plan", body: "alpha" });
    expect(plan.isError).toBe(false);
    const source = await call(client, "write_document", { title: "Source", body: "see [[Plan]]" });
    expect(source.text).toContain("maru://document/documentplan");
    expect((await call(client, "read_document", { id: "documentplan" })).text).toContain("\"path\":\"Plan\"");
    expect((await call(client, "search_documents", { query: "alpha" })).text).toContain("\"path\":\"Plan\"");
    expect((await call(client, "list_documents", {})).text).toContain("\"kind\":\"children\"");
    const edited = await call(client, "edit_document", { id: "documentplan", old_text: "alpha", new_text: "beta" });
    expect(edited.isError).toBe(false);
    const day = new Date().toISOString().slice(0, 10);
    const inbox = await call(client, "add_to_inbox", { text: "captured" });
    expect(inbox.text).toContain(`## ${day}`);
    expect(inbox.text).toContain("captured");

    const revisions = await callMethod(daemon.socketPath, "document.revisions", { id: "documentplan" });
    expect(revisions.revisions.map((revision) => revision.author)).toContain(DOCUMENTS_CONNECTOR_AUTHOR);
  }, 60_000);
});

async function connectStdio(socketPath: string): Promise<Client> {
  const input = new PassThrough();
  const output = new PassThrough();
  const serving = serveDocumentsMcp({ socketPath, stdin: input, stdout: output });
  serving.catch(() => undefined);
  const client = new Client({ name: "maru-test", version: "0.0.0" });
  clients.push(client);
  await client.connect(new LineTransport(input, output));
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly text: string }> {
  const result = await client.callTool({ name, arguments: args });
  const block = result.content[0];
  const text = block !== undefined && "text" in block && typeof block.text === "string" ? block.text : "";
  return { isError: result.isError === true, text };
}

class LineTransport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: unknown) => void;
  readonly #input: PassThrough;
  readonly #output: PassThrough;
  #buffer = "";

  constructor(input: PassThrough, output: PassThrough) {
    this.#input = input;
    this.#output = output;
  }

  start(): Promise<void> {
    this.#output.setEncoding("utf8");
    this.#output.on("data", (chunk: string) => {
      this.#buffer += chunk;
      let newline = this.#buffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.#buffer.slice(0, newline).replace(/\r$/, "");
        this.#buffer = this.#buffer.slice(newline + 1);
        if (line.trim().length > 0) {
          try {
            this.onmessage?.(JSON.parse(line) as unknown);
          } catch (error) {
            this.onerror?.(error instanceof Error ? error : new Error("bad line"));
          }
        }
        newline = this.#buffer.indexOf("\n");
      }
    });
    this.#output.on("close", () => {
      this.onclose?.();
    });
    return Promise.resolve();
  }

  async send(message: unknown): Promise<void> {
    const ready = this.#input.write(`${JSON.stringify(message)}\n`);
    if (ready) return;
    await new Promise((resolve) => {
      this.#input.once("drain", resolve);
    });
  }

  close(): Promise<void> {
    this.#input.end();
    return Promise.resolve();
  }
}
