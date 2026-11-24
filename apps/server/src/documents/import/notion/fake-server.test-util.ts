import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const GUIDE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHILD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATABASE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const IMAGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SYNC = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const CREATED = "2026-01-02T03:04:05.000Z";
const UPDATED = "2026-01-03T03:04:05.000Z";

export interface FakeNotion {
  readonly origin: string;
  readonly pages: number;
  readonly attachments: number;
  secretSeenOnFile(): boolean;
  close(): Promise<void>;
}

/** A Notion API that serves one workspace of every mapped block, plus one expiring file. */
export async function startFakeNotion(secret: string): Promise<FakeNotion> {
  let origin = "";
  let searches = 0;
  let imageReads = 0;
  let sawSecret = false;
  let next = 1;
  const nid = (): string => {
    const tail = next.toString(16).padStart(12, "0");
    next += 1;
    return `11111111-1111-4111-8111-${tail}`;
  };
  const bullet = nid();
  const toggle = nid();
  const toggleHeading = nid();
  const callout = nid();
  const table = nid();
  const columns = nid();
  const left = nid();
  const right = nid();

  const text = (value: string, annotations: Record<string, boolean> = {}): Record<string, unknown> => ({
    type: "text",
    plain_text: value,
    annotations,
    text: { content: value, link: null },
  });
  const apiBlock = (id: string, type: string, data: Record<string, unknown>, hasChildren = false): Record<string, unknown> => ({
    object: "block",
    id,
    type,
    has_children: hasChildren,
    archived: false,
    in_trash: false,
    [type]: data,
  });
  const hosted = (name: string, caption = ""): Record<string, unknown> => ({
    type: "file",
    file: { url: `${origin}/files/${name}`, expiry_time: "2099-01-01T00:00:00.000Z" },
    caption: caption.length === 0 ? [] : [text(caption)],
  });
  const imageData = (): Record<string, unknown> => {
    imageReads += 1;
    const token = imageReads === 1 ? "expired" : "fresh";
    return {
      type: "file",
      file: { url: `${origin}/files/diagram.png?token=${token}`, expiry_time: "2099-01-01T00:00:00.000Z" },
      caption: [text("Diagram")],
    };
  };
  const children = new Map<string, () => Record<string, unknown>[]>([
    [bullet, () => [apiBlock(nid(), "bulleted_list_item", { rich_text: [text("Nested item")] })]],
    [toggle, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Hidden")] })]],
    [toggleHeading, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Inside")] })]],
    [callout, () => [apiBlock(nid(), "paragraph", { rich_text: [text("More")] })]],
    [
      table,
      () => [
        apiBlock(nid(), "table_row", { cells: [[text("Name")], [text("Value")]] }),
        apiBlock(nid(), "table_row", { cells: [[text("A")], [text("line1\nline2")]] }),
      ],
    ],
    [columns, () => [apiBlock(left, "column", {}, true), apiBlock(right, "column", {}, true)]],
    [left, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Left")] })]],
    [right, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Right")] })]],
    [SYNC, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Copied line")] })]],
    [CHILD, () => [apiBlock(nid(), "paragraph", { rich_text: [text("Nested page.")] })]],
    [
      GUIDE,
      () => [
        apiBlock(nid(), "paragraph", {
          rich_text: [
            text("Hello", { bold: true }),
            text(" "),
            { type: "mention", plain_text: "Child", mention: { type: "page", page: { id: CHILD } } },
            text(" "),
            { type: "mention", plain_text: "2026-01-02", mention: { type: "date", date: { start: "2026-01-02" } } },
            text(" "),
            { type: "mention", plain_text: "Test Person", mention: { type: "user", user: {} } },
          ],
        }),
        apiBlock(nid(), "heading_1", { rich_text: [text("Title")] }),
        apiBlock(nid(), "heading_2", { rich_text: [text("Section")] }),
        apiBlock(nid(), "heading_3", { rich_text: [text("Detail")] }),
        apiBlock(nid(), "quote", { rich_text: [text("Quoted")] }),
        apiBlock(nid(), "divider", {}),
        apiBlock(nid(), "code", { rich_text: [text("const n = 1;")], language: "typescript" }),
        apiBlock(nid(), "equation", { expression: "e=mc^2" }),
        apiBlock(bullet, "bulleted_list_item", { rich_text: [text("Parent item")] }, true),
        apiBlock(nid(), "numbered_list_item", { rich_text: [text("First")] }),
        apiBlock(nid(), "numbered_list_item", { rich_text: [text("Second")] }),
        apiBlock(nid(), "to_do", { rich_text: [text("Open task")], checked: false }),
        apiBlock(nid(), "to_do", { rich_text: [text("Done task")], checked: true }),
        apiBlock(toggle, "toggle", { rich_text: [text("Toggle title")] }, true),
        apiBlock(toggleHeading, "heading_2", { rich_text: [text("Toggle heading")], is_toggleable: true }, true),
        apiBlock(callout, "callout", { rich_text: [text("Watch this")], icon: { type: "emoji", emoji: "💡" } }, true),
        apiBlock(table, "table", { table_width: 2, has_column_header: true }, true),
        apiBlock(IMAGE, "image", imageData()),
        apiBlock(nid(), "file", hosted("brief.txt")),
        apiBlock(nid(), "pdf", hosted("paper.pdf")),
        apiBlock(nid(), "video", hosted("clip.mp4")),
        apiBlock(nid(), "audio", hosted("sound.mp3")),
        apiBlock(nid(), "image", {
          type: "external",
          external: { url: "https://example.com/cover.png" },
          caption: [text("Cover")],
        }),
        apiBlock(nid(), "bookmark", { url: "https://example.com/bookmark", caption: [text("Bookmark")] }),
        apiBlock(nid(), "embed", { url: "https://example.com/embed", caption: [text("Embed")] }),
        apiBlock(nid(), "link_preview", { url: "https://example.com/preview", caption: [text("Preview")] }),
        apiBlock(CHILD, "child_page", { title: "Child" }),
        apiBlock(DATABASE, "child_database", { title: "Tasks" }),
        apiBlock(nid(), "link_to_page", { type: "page_id", page_id: CHILD }),
        apiBlock(columns, "column_list", {}, true),
        apiBlock(SYNC, "synced_block", { synced_from: null }, true),
        apiBlock(nid(), "synced_block", { synced_from: { type: "block_id", block_id: SYNC } }),
        apiBlock(nid(), "table_of_contents", {}),
        apiBlock(nid(), "breadcrumb", {}),
        apiBlock(nid(), "unsupported", {}),
      ],
    ],
  ]);

  const page = (id: string, title: string, parent: Record<string, unknown>, updated: string): Record<string, unknown> => ({
    object: "page",
    id,
    created_time: CREATED,
    last_edited_time: updated,
    archived: false,
    in_trash: false,
    parent,
    properties: { Name: { id: "title", type: "title", title: [text(title)] } },
  });

  const send = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
    const payload = Buffer.from(JSON.stringify(body));
    response.writeHead(status, { "content-type": "application/json", "content-length": String(payload.length), ...headers });
    response.end(payload);
  };
  const leaked = (req: IncomingMessage, url: URL): boolean => {
    if (url.href.includes(secret)) return true;
    for (const value of Object.values(req.headers)) {
      const header = Array.isArray(value) ? value.join(" ") : (value ?? "");
      if (header.includes(secret)) return true;
    }
    return false;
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

  const server = createServer((req, response) => {
    void handle(req, response);
  });

  const handle = async (req: IncomingMessage, response: ServerResponse): Promise<void> => {
    const raw = await readBody(req);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname.startsWith("/files/")) {
      if (leaked(req, url)) sawSecret = true;
      const name = url.pathname.slice("/files/".length);
      if (name === "diagram.png" && url.searchParams.get("token") !== "fresh") {
        response.writeHead(403);
        response.end("expired");
        return;
      }
      const bytes: Record<string, { type: string; body: string }> = {
        "diagram.png": { type: "image/png", body: "png-bytes" },
        "brief.txt": { type: "text/plain", body: "brief" },
        "paper.pdf": { type: "application/pdf", body: "pdf" },
        "clip.mp4": { type: "video/mp4", body: "video" },
        "sound.mp3": { type: "audio/mpeg", body: "audio" },
      };
      const file = bytes[name];
      if (file === undefined) {
        response.writeHead(404);
        response.end("missing");
        return;
      }
      response.writeHead(200, { "content-type": file.type });
      response.end(file.body);
      return;
    }
    if (req.headers.authorization !== `Bearer ${secret}`) {
      send(response, 401, { object: "error", status: 401, code: "unauthorized" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/search") {
      searches += 1;
      if (searches === 1) {
        send(response, 429, { object: "error", status: 429, code: "rate_limited" }, { "retry-after": "0" });
        return;
      }
      if (searchValue(raw) === "database") {
        send(response, 200, { object: "list", results: [], has_more: false, next_cursor: null });
        return;
      }
      send(response, 200, {
        object: "list",
        results: [
          page(GUIDE, "Guide", { type: "workspace", workspace: true }, UPDATED),
          page(CHILD, "Child", { type: "page_id", page_id: GUIDE }, "2026-01-04T03:04:05.000Z"),
        ],
        has_more: false,
        next_cursor: null,
      });
      return;
    }
    const childrenMatch = /^\/v1\/blocks\/([^/]+)\/children$/.exec(url.pathname);
    if (req.method === "GET" && childrenMatch !== null) {
      const id = decodeURIComponent(childrenMatch[1] ?? "");
      const list = children.get(id);
      send(response, 200, { object: "list", results: list === undefined ? [] : list(), has_more: false, next_cursor: null });
      return;
    }
    const blockMatch = /^\/v1\/blocks\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && blockMatch !== null) {
      const id = decodeURIComponent(blockMatch[1] ?? "");
      if (id === IMAGE) {
        send(response, 200, apiBlock(IMAGE, "image", imageData()));
        return;
      }
      send(response, 404, { object: "error", status: 404, code: "object_not_found" });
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
  origin = `http://127.0.0.1:${String(address.port)}`;

  return {
    origin,
    pages: 2,
    attachments: 5,
    secretSeenOnFile: () => sawSecret,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}
