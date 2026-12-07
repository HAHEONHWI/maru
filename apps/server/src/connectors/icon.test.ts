import type { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eventsAfter, migrate, openDatabase } from "../db/database.js";
import { removeTempDirs, tempDatabaseFile } from "../db/temp-database.test-util.js";
import type { FetchLike } from "../providers/types.js";
import { addConnector, readConnector } from "./connectors.js";
import { ICON_MAX_BYTES, iconCandidates, refreshConnectorIcon, sniff } from "./icon.js";

const T0 = "2026-12-01T00:00:00.000Z";
const URL_HTTP = "https://mcp.example.com/mcp";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const ICO = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');
const HTML_WITH_SVG = Buffer.from('<!doctype html><html><head><title>x</title></head><body><svg viewBox="0 0 1 1"/></body></html>');

const databases: DatabaseSync[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const db of databases.splice(0)) db.close();
  removeTempDirs();
});

describe("icon candidates", () => {
  it("tries declared icons first, light before dark, then the site favicon, then the parent domain", () => {
    const declared = [
      { src: "https://mcp.example.com/dark.png", theme: "dark" as const },
      { src: "https://mcp.example.com/light.png", theme: "light" as const },
      { src: "data:image/png;base64,iVBORw0KGgo=" },
    ];
    expect(iconCandidates({ transport: "http", url: URL_HTTP }, declared)).toEqual([
      "https://mcp.example.com/light.png",
      "data:image/png;base64,iVBORw0KGgo=",
      "https://mcp.example.com/dark.png",
      "https://mcp.example.com/favicon.ico",
      "https://example.com/favicon.ico",
    ]);
  });

  it("skips a declared icon on another origin", () => {
    const declared = [
      { src: "https://cdn.example.net/logo.png" },
      { src: "http://mcp.example.com/logo.png" },
      { src: "/logo.png" },
    ];
    expect(iconCandidates({ transport: "http", url: URL_HTTP }, declared)).toEqual([
      "https://mcp.example.com/favicon.ico",
      "https://example.com/favicon.ico",
    ]);
  });

  it("falls back to no parent domain for a two-label host or an IP address", () => {
    expect(iconCandidates({ transport: "http", url: "https://example.com/mcp" }, [])).toEqual([
      "https://example.com/favicon.ico",
    ]);
    expect(iconCandidates({ transport: "http", url: "http://127.0.0.1:9/mcp" }, [])).toEqual([
      "http://127.0.0.1:9/favicon.ico",
    ]);
  });

  it("gives a stdio connector only its declared data icons", () => {
    const target = { transport: "stdio" as const, command: "wiki-mcp", args: [], cwd: null };
    const declared = [{ src: "https://example.com/logo.png" }, { src: "data:image/svg+xml,%3Csvg%2F%3E" }];
    expect(iconCandidates(target, declared)).toEqual(["data:image/svg+xml,%3Csvg%2F%3E"]);
  });
});

describe("sniff", () => {
  it("names each image type from its first bytes", () => {
    expect(sniff(PNG)).toBe("image/png");
    expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniff(Buffer.from("GIF89a....."))).toBe("image/gif");
    expect(sniff(Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 "))).toBe("image/webp");
    expect(sniff(ICO)).toBe("image/x-icon");
    expect(sniff(SVG)).toBe("image/svg+xml");
  });

  it("refuses HTML, text, and empty bytes", () => {
    expect(sniff(HTML_WITH_SVG)).toBeNull();
    expect(sniff(Buffer.from("not found"))).toBeNull();
    expect(sniff(new Uint8Array())).toBeNull();
  });
});

describe("refreshConnectorIcon", () => {
  it("stores a declared data icon with the sniffed type and sends one connector event", async () => {
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    const mark = lastSeq(db);
    const lying = `data:image/jpeg;base64,${PNG.toString("base64")}`;

    await refreshConnectorIcon(db, connector, [{ src: lying }], undefined, T0);

    expect(readConnector(db, "wiki")?.icon).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(eventsAfter(db, mark).map((event) => [event.type, event.ref])).toEqual([["connector", "wiki"]]);
  });

  it("fetches the favicon once, without credentials, and ignores its Content-Type", async () => {
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    const site = fakeSite({ "https://mcp.example.com/favicon.ico": { body: ICO, type: "text/html" } });

    await refreshConnectorIcon(db, connector, [], site.fetch, T0);

    expect(readConnector(db, "wiki")?.icon).toBe(`data:image/x-icon;base64,${ICO.toString("base64")}`);
    expect(site.requests).toEqual([
      { url: "https://mcp.example.com/favicon.ico", accept: "image/*", authorization: null, credentials: "omit" },
    ]);
  });

  it("refuses HTML served as an icon and uses the parent domain's favicon", async () => {
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    const site = fakeSite({
      "https://mcp.example.com/favicon.ico": { body: HTML_WITH_SVG, type: "image/x-icon" },
      "https://example.com/favicon.ico": { body: SVG, type: "image/svg+xml" },
    });

    await refreshConnectorIcon(db, connector, [], site.fetch, T0);

    expect(readConnector(db, "wiki")?.icon).toBe(`data:image/svg+xml;base64,${SVG.toString("base64")}`);
    expect(site.requests.map((request) => request.url)).toEqual([
      "https://mcp.example.com/favicon.ico",
      "https://example.com/favicon.ico",
    ]);
  });

  it("refuses a body over 64 KiB and keeps one at the limit", async () => {
    const db = open();
    const over = addWiki(db, "https://over.example.com/mcp");
    const exact = addWiki(db, "https://exact.example.com/mcp", "exact");
    const filled = (size: number) => Buffer.concat([PNG, Buffer.alloc(size - PNG.byteLength)]);
    const site = fakeSite({
      "https://over.example.com/favicon.ico": { body: filled(ICON_MAX_BYTES + 1) },
      "https://exact.example.com/favicon.ico": { body: filled(ICON_MAX_BYTES) },
    });
    const mark = lastSeq(db);

    await refreshConnectorIcon(db, over, [], site.fetch, T0);
    await refreshConnectorIcon(db, exact, [], site.fetch, T0);

    expect(readConnector(db, "wiki")?.icon).toBeNull();
    expect(readConnector(db, "exact")?.icon).toBe(`data:image/png;base64,${filled(ICON_MAX_BYTES).toString("base64")}`);
    expect(eventsAfter(db, mark).map((event) => event.ref)).toEqual(["exact"]);
  });

  it("refuses an icon whose redirect ends on plain http", async () => {
    const db = open();
    const connector = addWiki(db, "https://example.com/mcp");
    const site = fakeSite({
      "https://example.com/favicon.ico": { body: PNG, finalUrl: "http://example.net/favicon.ico" },
    });

    await refreshConnectorIcon(db, connector, [], site.fetch, T0);

    expect(readConnector(db, "wiki")?.icon).toBeNull();
  });

  it("keeps a loopback connector's own http favicon", async () => {
    const db = open();
    const connector = addWiki(db, "http://127.0.0.1:9/mcp");
    const site = fakeSite({ "http://127.0.0.1:9/favicon.ico": { body: PNG } });

    await refreshConnectorIcon(db, connector, [], site.fetch, T0);

    expect(readConnector(db, "wiki")?.icon).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
  });

  it("fetches nothing without a fetch and never throws on a failing one", async () => {
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    await refreshConnectorIcon(db, connector, [{ src: "https://mcp.example.com/logo.png" }], undefined, T0);
    expect(readConnector(db, "wiki")?.icon).toBeNull();

    const other = addWiki(db, "https://other.example.com/mcp", "other");
    const failing: FetchLike = () => Promise.reject(new TypeError("offline"));
    await expect(refreshConnectorIcon(db, other, [], failing, T0)).resolves.toBeUndefined();
    expect(readConnector(db, "other")?.icon).toBeNull();
  });

  it("gives up after 3 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    const hanging: FetchLike = () => new Promise(() => undefined);

    const done = refreshConnectorIcon(db, connector, [], hanging, T0);
    await vi.advanceTimersByTimeAsync(3_000);
    await done;

    expect(readConnector(db, "wiki")?.icon).toBeNull();
  });

  it("looks again only after 24 hours, and never once an icon is stored", async () => {
    const db = open();
    const connector = addWiki(db, URL_HTTP);
    const site = fakeSite({});

    await refreshConnectorIcon(db, connector, [], site.fetch, T0);
    expect(site.requests).toHaveLength(2);

    await refreshConnectorIcon(db, connector, [], site.fetch, at(23));
    expect(site.requests).toHaveLength(2);

    site.serve("https://mcp.example.com/favicon.ico", { body: PNG });
    await refreshConnectorIcon(db, connector, [], site.fetch, at(24));
    expect(site.requests).toHaveLength(3);
    const stored = readConnector(db, "wiki");
    expect(stored?.icon).toBe(`data:image/png;base64,${PNG.toString("base64")}`);

    const mark = lastSeq(db);
    await refreshConnectorIcon(db, connector, [], site.fetch, at(72));
    expect(site.requests).toHaveLength(3);
    expect(readConnector(db, "wiki")).toEqual(stored);
    expect(eventsAfter(db, mark)).toEqual([]);
  });
});

type Served = { readonly body: Uint8Array; readonly type?: string; readonly finalUrl?: string };

type SeenRequest = {
  readonly url: string;
  readonly accept: string | null;
  readonly authorization: string | null;
  readonly credentials: RequestInit["credentials"];
};

function fakeSite(pages: Record<string, Served>): {
  fetch: FetchLike;
  requests: SeenRequest[];
  serve(url: string, page: Served): void;
} {
  const served = new Map(Object.entries(pages));
  const requests: SeenRequest[] = [];
  const fetch: FetchLike = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    requests.push({
      url,
      accept: headers.get("accept"),
      authorization: headers.get("authorization"),
      credentials: init?.credentials,
    });
    const page = served.get(url);
    if (page === undefined) return Promise.resolve(new Response("not found", { status: 404 }));
    const response = new Response(Buffer.from(page.body), {
      status: 200,
      headers: page.type === undefined ? {} : { "content-type": page.type },
    });
    if (page.finalUrl !== undefined) Object.defineProperty(response, "url", { value: page.finalUrl });
    return Promise.resolve(response);
  };
  return {
    fetch,
    requests,
    serve(url, page) {
      served.set(url, page);
    },
  };
}

function open(): DatabaseSync {
  const db = openDatabase(tempDatabaseFile());
  migrate(db);
  databases.push(db);
  return db;
}

function addWiki(db: DatabaseSync, url: string, id = "wiki") {
  return addConnector(db, { id, title: "Team wiki", auth: "none", target: { transport: "http", url } }, T0);
}

function at(hours: number): string {
  return new Date(Date.parse(T0) + hours * 60 * 60 * 1000).toISOString();
}

function lastSeq(db: DatabaseSync): number {
  return eventsAfter(db, 0).at(-1)?.seq ?? 0;
}
