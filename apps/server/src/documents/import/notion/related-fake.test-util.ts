import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const AUTHORS = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOOKS = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DUNE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CREATED = "2026-01-02T03:04:05.000Z";
const UPDATED = "2026-01-03T03:04:05.000Z";

export interface RelatedNotion {
  readonly origin: string;
  close(): Promise<void>;
}

/** Two databases. Authors owns the relation; Books is the paired side. */
export async function startRelatedNotion(secret: string): Promise<RelatedNotion> {
  const authors = database(AUTHORS, "Authors", "Books", "books", BOOKS, "authors", "Authors");
  const books = database(BOOKS, "Books", "Authors", "authors", AUTHORS, "books", "Books");
  const ada = page(ADA, "Ada", AUTHORS, "Books", "books", DUNE);
  const dune = page(DUNE, "Dune", BOOKS, "Authors", "authors", ADA);
  const rows = new Map<string, Record<string, unknown>[]>([
    [AUTHORS, [ada]],
    [BOOKS, [dune]],
  ]);
  const records = new Map<string, Record<string, unknown>>([
    [AUTHORS, authors],
    [BOOKS, books],
  ]);

  const send = (response: ServerResponse, status: number, body: unknown): void => {
    const payload = Buffer.from(JSON.stringify(body));
    response.writeHead(status, { "content-type": "application/json", "content-length": String(payload.length) });
    response.end(payload);
  };
  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      req.on("end", () => {
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
      req.on("error", reject);
    });
  const searchValue = (raw: string): string => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== "object" || parsed === null) return "";
      const filter = (parsed as { filter?: { value?: unknown } }).filter;
      return typeof filter?.value === "string" ? filter.value : "";
    } catch {
      return "";
    }
  };
  const list = (results: readonly unknown[]): Record<string, unknown> => ({
    object: "list",
    results,
    has_more: false,
    next_cursor: null,
  });

  const server = createServer((req, response) => {
    void handle(req, response);
  });
  const handle = async (req: IncomingMessage, response: ServerResponse): Promise<void> => {
    const raw = await readBody(req);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.headers.authorization !== `Bearer ${secret}`) {
      send(response, 401, { object: "error", status: 401, code: "unauthorized" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/search") {
      const results = searchValue(raw) === "database" ? [authors, books] : [];
      send(response, 200, list(results));
      return;
    }
    const databaseMatch = /^\/v1\/databases\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && databaseMatch !== null) {
      const found = records.get(decodeURIComponent(databaseMatch[1] ?? ""));
      if (found === undefined) {
        send(response, 404, { object: "error", status: 404, code: "object_not_found" });
        return;
      }
      send(response, 200, found);
      return;
    }
    const queryMatch = /^\/v1\/databases\/([^/]+)\/query$/.exec(url.pathname);
    if (req.method === "POST" && queryMatch !== null) {
      send(response, 200, list(rows.get(decodeURIComponent(queryMatch[1] ?? "")) ?? []));
      return;
    }
    if (req.method === "GET" && /^\/v1\/blocks\/[^/]+\/children$/.test(url.pathname)) {
      send(response, 200, list([]));
      return;
    }
    send(response, 404, { object: "error", status: 404, code: "object_not_found" });
  };

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fake notion did not listen");
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}

function database(
  id: string,
  title: string,
  propertyName: string,
  propertyId: string,
  target: string,
  pairedId: string,
  pairedName: string,
): Record<string, unknown> {
  return {
    object: "database",
    id,
    created_time: CREATED,
    last_edited_time: UPDATED,
    archived: false,
    in_trash: false,
    title: [{ plain_text: title }],
    description: [],
    parent: { type: "workspace", workspace: true },
    properties: {
      Name: { id: "title", type: "title", title: {} },
      [propertyName]: {
        id: propertyId,
        type: "relation",
        relation: {
          database_id: target,
          type: "dual_property",
          dual_property: { synced_property_id: pairedId, synced_property_name: pairedName },
        },
      },
    },
  };
}

function page(
  id: string,
  title: string,
  databaseId: string,
  propertyName: string,
  propertyId: string,
  target: string,
): Record<string, unknown> {
  return {
    object: "page",
    id,
    created_time: CREATED,
    last_edited_time: UPDATED,
    archived: false,
    in_trash: false,
    parent: { type: "database_id", database_id: databaseId },
    properties: {
      Name: { id: "title", type: "title", title: [{ type: "text", plain_text: title }] },
      [propertyName]: { id: propertyId, type: "relation", has_more: false, relation: [{ id: target }] },
    },
  };
}
