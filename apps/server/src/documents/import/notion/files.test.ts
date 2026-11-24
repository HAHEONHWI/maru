import { describe, expect, it } from "vitest";
import type { NotionBlock } from "./client.js";
import { downloadFile, loadHostedFile, type HostedFileLink } from "./files.js";

const BLOCK = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function hosted(url: string, expiry: number | null): HostedFileLink {
  return { kind: "file", url, name: "diagram.png", expiry, caption: [] };
}

function image(url: string): NotionBlock {
  return {
    id: BLOCK,
    type: "image",
    hasChildren: false,
    data: {
      type: "file",
      file: { url, expiry_time: "2099-01-01T00:00:00.000Z" },
      caption: [],
    },
  };
}

describe("Notion hosted files", () => {
  it("fetches a fresh block after the first download fails", async () => {
    const urls: string[] = [];
    const loaded = await loadHostedFile({
      blockId: BLOCK,
      link: hosted("https://files.example/diagram.png?token=expired", null),
      now: 0,
      readBlock: () => Promise.resolve(image("https://files.example/diagram.png?token=fresh")),
      download: (url) => {
        urls.push(url);
        if (url.includes("expired")) return Promise.resolve({ ok: false as const, status: 403 });
        return Promise.resolve({ ok: true as const, bytes: Uint8Array.of(1, 2, 3), type: "image/png" });
      },
    });
    expect(loaded.kind).toBe("file");
    expect(urls).toEqual([
      "https://files.example/diagram.png?token=expired",
      "https://files.example/diagram.png?token=fresh",
    ]);
  });

  it("reads the block again when the link is already expired", async () => {
    const urls: string[] = [];
    const loaded = await loadHostedFile({
      blockId: BLOCK,
      link: hosted("https://files.example/diagram.png?token=expired", 1),
      now: 10,
      readBlock: () => Promise.resolve(image("https://files.example/diagram.png?token=fresh")),
      download: (url) => {
        urls.push(url);
        return Promise.resolve({ ok: true as const, bytes: Uint8Array.of(4), type: "image/png" });
      },
    });
    expect(loaded.kind).toBe("file");
    expect(urls).toEqual(["https://files.example/diagram.png?token=fresh"]);
  });

  it("downloads without the integration secret and ignores a non-http URL", async () => {
    let headers = new Headers();
    const fetchImpl: typeof fetch = (_url, init) => {
      headers = new Headers(init?.headers);
      return Promise.resolve(new Response(Uint8Array.of(1), { status: 200, headers: { "content-type": "text/plain" } }));
    };
    const saved = await downloadFile("https://files.example/brief.txt", fetchImpl);
    expect(saved.ok).toBe(true);
    expect(headers.get("accept")).toBe("*/*");
    expect(headers.get("authorization")).toBeNull();
    expect([...headers.keys()]).toEqual(["accept"]);
    const refused = await downloadFile("ftp://files.example/brief.txt", () => Promise.reject(new Error("fetched")));
    expect(refused).toEqual({ ok: false, status: 0 });
  });
});
