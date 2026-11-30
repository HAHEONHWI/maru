import { afterEach, describe, expect, it, vi } from "vitest";
import { createNotionClient, notionId, transientNetworkError, type Clock } from "./client.js";

const SECRET = "secret-canary-notion-7f3a";
const PAGE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function manualClock(): Clock & { sleeps: number[] } {
  let time = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => time,
    sleep: (ms) => {
      sleeps.push(ms);
      time += ms;
      return Promise.resolve();
    },
  };
}

function page(): Record<string, unknown> {
  return {
    object: "page",
    id: PAGE_ID,
    created_time: "2026-01-02T03:04:05.000Z",
    last_edited_time: "2026-01-03T03:04:05.000Z",
    archived: false,
    in_trash: false,
    parent: { type: "workspace", workspace: true },
    properties: { Name: { type: "title", title: [{ plain_text: "Guide" }] } },
  };
}

function json(status: number, body: unknown, headers?: Record<string, string>): Response {
  const payload = JSON.stringify(body);
  if (headers === undefined) return new Response(payload, { status });
  return new Response(payload, { status, headers });
}

function addressOf(url: Parameters<typeof fetch>[0]): string {
  if (typeof url === "string") return url;
  if (url instanceof URL) return url.toString();
  return url.url;
}

function bodyText(body: unknown): string {
  return typeof body === "string" ? body : "";
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Notion client", () => {
  it("waits out the rate limit on the default clock while the wall clock stands still", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    let calls = 0;
    const client = createNotionClient({
      secret: SECRET,
      origin: "https://notion.example",
      fetch: (() => {
        calls += 1;
        return Promise.resolve(json(200, { object: "block", id: "0".repeat(32), type: "paragraph", has_children: false, paragraph: { rich_text: [] } }));
      }) as typeof fetch,
    });
    const started = performance.now();
    for (let index = 0; index < 4; index += 1) await client.block("0".repeat(32));
    expect(calls).toBe(4);
    expect(performance.now() - started).toBeGreaterThanOrEqual(1000);
  });

  it("normalizes ids", () => {
    expect(notionId("AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA")).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(notionId(PAGE_ID)).toBe(PAGE_ID);
    expect(() => notionId("not-an-id")).toThrow(/unexpected id/);
  });

  it("waits for Retry-After and still returns the page", async () => {
    const clock = manualClock();
    let calls = 0;
    const bodies: unknown[] = [];
    const fetchImpl: typeof fetch = (url, init) => {
      expect(addressOf(url)).toBe("https://notion.example/v1/search");
      expect(new Headers(init?.headers).get("notion-version")).toBe("2022-06-28");
      bodies.push(JSON.parse(bodyText(init?.body)) as unknown);
      calls += 1;
      if (calls === 1) return Promise.resolve(json(429, { message: SECRET }, { "retry-after": "2" }));
      return Promise.resolve(json(200, { object: "list", results: [page()], has_more: false, next_cursor: null }));
    };
    const client = createNotionClient({ secret: SECRET, origin: "https://notion.example", fetch: fetchImpl, clock });
    const pages = await client.searchPages();
    expect(pages.map((item) => item.title)).toEqual(["Guide"]);
    expect(clock.sleeps).toEqual([2000]);
    expect(bodies[0]).toEqual({
      filter: { property: "object", value: "page" },
      sort: { direction: "ascending", timestamp: "last_edited_time" },
      page_size: 100,
    });
  });

  it("treats 529 like 429", async () => {
    const clock = manualClock();
    let calls = 0;
    const fetchImpl: typeof fetch = () => {
      calls += 1;
      if (calls === 1) return Promise.resolve(json(529, {}, { "retry-after": "2" }));
      return Promise.resolve(json(200, { object: "list", results: [page()], has_more: false, next_cursor: null }));
    };
    const client = createNotionClient({ secret: SECRET, origin: "https://notion.example", fetch: fetchImpl, clock });
    expect(await client.searchPages()).toHaveLength(1);
    expect(clock.sleeps).toEqual([2000]);
  });

  it("paces the fourth request", async () => {
    const clock = manualClock();
    const fetchImpl: typeof fetch = () =>
      Promise.resolve(json(200, { object: "list", results: [], has_more: false, next_cursor: null }));
    const client = createNotionClient({ secret: SECRET, origin: "https://notion.example", fetch: fetchImpl, clock });
    for (let index = 0; index < 4; index += 1) await client.searchPages();
    expect(clock.sleeps).toEqual([1000]);
  });

  it("does not follow a redirect or repeat the secret from an error", async () => {
    const refused: typeof fetch = () => Promise.resolve(json(401, { message: SECRET }));
    const client = createNotionClient({
      secret: SECRET,
      origin: "https://notion.example",
      fetch: refused,
      clock: manualClock(),
    });
    await expect(client.searchPages()).rejects.toThrow("Notion refused the integration secret");

    const leaked: typeof fetch = () => Promise.resolve(json(500, { message: `bad ${SECRET}` }));
    const failing = createNotionClient({ secret: SECRET, origin: "https://notion.example", fetch: leaked, clock: manualClock() });
    await expect(failing.searchPages()).rejects.toThrow(/\[redacted\]/);
    await expect(failing.searchPages()).rejects.not.toThrow(new RegExp(SECRET));

    let redirectCalls = 0;
    const redirect: typeof fetch = () => {
      redirectCalls += 1;
      return Promise.resolve(json(302, {}, { location: "https://files.example/secret" }));
    };
    const redirected = createNotionClient({
      secret: SECRET,
      origin: "https://notion.example",
      fetch: redirect,
      clock: manualClock(),
    });
    await expect(redirected.searchPages()).rejects.toThrow(/redirected/);
    expect(redirectCalls).toBe(1);
  });

  it("queries a database and reads a page property", async () => {
    const paths: string[] = [];
    const fetchImpl: typeof fetch = (url, init) => {
      paths.push(`${init?.method ?? "GET"} ${addressOf(url)}`);
      return Promise.resolve(json(200, { object: "list", results: [], has_more: false, next_cursor: null }));
    };
    const client = createNotionClient({ secret: SECRET, origin: "https://notion.example", fetch: fetchImpl, clock: manualClock() });
    await client.queryRows(`/v1/databases/${PAGE_ID}/query`);
    await client.pageProperty(PAGE_ID, "authors");
    expect(paths).toEqual([
      `POST https://notion.example/v1/databases/${PAGE_ID}/query`,
      `GET https://notion.example/v1/pages/${PAGE_ID}/properties/authors?page_size=100`,
    ]);
  });
});

describe("a dropped connection", () => {
  it("retries a reset socket and gives up on a refusal from Notion itself", async () => {
    const reset = Object.assign(new Error("fetch failed"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
    expect(transientNetworkError(reset)).toBe(true);
    expect(transientNetworkError(new Error("Notion refused the integration secret"))).toBe(false);
    let calls = 0;
    let at = 0;
    const client = createNotionClient({
      secret: "secret_test",
      origin: "http://127.0.0.1:1",
      clock: {
        now: () => at,
        sleep: (ms) => {
          at += Math.max(ms, 1);
          return Promise.resolve();
        },
      },
      fetch: (() => {
        calls += 1;
        if (calls === 1) return Promise.reject(reset);
        return Promise.resolve(new Response(JSON.stringify({ object: "block", id: "0".repeat(32), type: "paragraph", has_children: false, paragraph: { rich_text: [] } }), { status: 200 }));
      }),
    });
    await client.block("0".repeat(32));
    expect(calls).toBe(2);
  });
});
